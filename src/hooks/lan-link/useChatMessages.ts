import { useCallback, useEffect, useRef, useState } from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { requestDeleteConfirm } from '../useDeleteConfirm'
import { mergeMessage, mergeMessages } from '../../lib/conversations'
import {
  isShadowPeer,
  loadShadowMessages,
  loadShadowPeers,
  saveShadowMessages,
} from '../../lib/shadowPeers'
import type {
  AppSummary,
  BatchFailedFile,
  BatchFavorite,
  BatchRetryingEvent,
  BatchSummary,
  ChatMessage,
  ClearFolders,
  DropRequest,
  MessagesClearedEvent,
  TransferEvent,
} from '../../types'
import { BULK_BATCH_THRESHOLD, PAGE_SIZE } from './constants'

/** 批次摘要进度同步的最小间隔：逐帧进度按此频率重算摘要，终态立即同步 */
const BATCH_SUMMARY_SYNC_MS = 200
/** 传输中的批次向后端对账的间隔：事件漏收（中途进入会话）时卡片也能回到真实完成状态 */
const BATCH_SUMMARY_REFRESH_MS = 1500
/// 用户手动暂停的批次不会新增进度，低频对账即可
const PAUSED_BATCH_SUMMARY_REFRESH_MS = 10_000
/** 已取消 / 已删除的批次：刷新后仍不能被历史分页带回来 */
const DISMISSED_BATCHES_KEY = 'lanlink.dismissedBatches'

function loadDismissedBatches(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_BATCHES_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return new Set(
      Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [],
    )
  } catch {
    return new Set()
  }
}

function saveDismissedBatches(ids: Set<string>) {
  try {
    localStorage.setItem(DISMISSED_BATCHES_KEY, JSON.stringify([...ids]))
  } catch {
    /* 存储不可用时只保留内存态 */
  }
}

interface ChatMessagesDeps {
  showToast: (text: string) => void
  /** 清空指定设备的共享系统提示 */
  clearNotices: (peerId: string) => void
  setDropRequest: (request: DropRequest | null) => void
}

/** 本地已是终态时保留状态与进度，只补全后端随后回传的路径等字段 */
function keepTerminalFields(current: ChatMessage, incoming: ChatMessage): ChatMessage {
  return {
    ...incoming,
    ...current,
    filePath: current.filePath ?? incoming.filePath,
    fileSize: current.fileSize ?? incoming.fileSize,
    errorMessage: current.errorMessage ?? incoming.errorMessage,
    durationMs: current.durationMs || incoming.durationMs,
  }
}

function sameFailedFiles(a: BatchFailedFile[], b: BatchFailedFile[]): boolean {
  return (
    a.length === b.length &&
    a.every((file, index) => {
      const fresh = b[index]
      return (
        file.id === fresh?.id &&
        (file.fileName ?? '') === (fresh?.fileName ?? '') &&
        (file.fileSize ?? 0) === (fresh?.fileSize ?? 0) &&
        (file.filePath ?? '') === (fresh?.filePath ?? '') &&
        (file.errorMessage ?? '') === (fresh?.errorMessage ?? '')
      )
    })
  )
}

/** 删除确认只针对接收的文件：发送端撤回（recall）与非文件消息不弹窗 */
function hasIncomingFile(messages: ChatMessage[]): boolean {
  return messages.some((message) => message.direction === 'in' && message.kind === 'file')
}

/** 聊天消息、未读、收藏文件与历史分页 */
export function useChatMessages({ showToast, clearNotices, setDropRequest }: ChatMessagesDeps) {
  const [byPeer, setByPeer] = useState<Record<string, ChatMessage[]>>({})
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  /** 分页加载的历史消息只写入 chatMessages，不进 byPeer；删除确认需要从这里补查 */
  const chatMessagesRef = useRef<ChatMessage[]>([])
  chatMessagesRef.current = chatMessages
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  /** 正在删除 / 撤回的消息与批次：卡片据此显示全卡 loading */
  const [deletingIds, setDeletingIds] = useState<Set<string>>(() => new Set())
  const [deletingBatchIds, setDeletingBatchIds] = useState<Set<string>>(() => new Set())
  const [favoriteFiles, setFavoriteFiles] = useState<ChatMessage[]>([])
  /** 批次级收藏：一批文件只对应一条记录，列表只在收藏页可见时拉取 */
  const [batchFavorites, setBatchFavorites] = useState<BatchFavorite[]>([])
  /** 已收藏的批次 id，聊天宫格只靠它判断星标状态 */
  const [favoriteBatchIds, setFavoriteBatchIds] = useState<Set<string>>(() => new Set())
  /** 收藏/便签/信任的计数摘要：启动与事件后只取标量，不拉列表 */
  const [summary, setSummary] = useState<AppSummary | null>(null)
  /** 收藏视图是否打开：只有打开时才需要重拉完整收藏列表 */
  const favoritesVisibleRef = useRef(false)

  const setFavoritesVisible = useCallback((visible: boolean) => {
    favoritesVisibleRef.current = visible
  }, [])

  const refreshSummary = useCallback(async () => {
    try {
      setSummary(await api.getAppSummary())
    } catch {
      /* 计数失败不阻断界面 */
    }
  }, [])

  /** 收藏变化后：计数必刷，列表仅在收藏页可见时重拉 */
  const refreshFavorites = useCallback(() => {
    if (favoritesVisibleRef.current) {
      void api.getFavoriteFiles().then(setFavoriteFiles).catch(() => {})
    }
    void api.getBatchFavoriteIds().then((ids) => setFavoriteBatchIds(new Set(ids))).catch(() => {})
    void refreshSummary()
  }, [refreshSummary])

  /** 收藏页打开时拉取完整的批次收藏记录（含展示快照） */
  const loadBatchFavorites = useCallback(async () => {
    try {
      const list = await api.getBatchFavorites()
      setBatchFavorites(list)
      setFavoriteBatchIds(new Set(list.map((item) => item.batchId)))
    } catch {
      /* 列表失败时保持现状 */
    }
  }, [])

  // 启动只取已收藏批次 id，让聊天宫格立即显示正确星标
  useEffect(() => {
    void api
      .getBatchFavoriteIds()
      .then((ids) => setFavoriteBatchIds(new Set(ids)))
      .catch(() => {})
  }, [])
  /** history page 携带的批次摘要，不参与聊天分页游标 */
  const [batchFiles, setBatchFiles] = useState<Record<string, BatchSummary>>({})
  const [activePeerId, setActivePeerId] = useState<string | null>(null)
  const [unread, setUnread] = useState<Record<string, number>>({})
  /** 未读只看本次运行期间到达的消息：早于此刻的消息属于历史（启动恢复/状态扫描重播），不再计未读 */
  const sessionStartedAt = useRef(Date.now())
  /** 已处理过的入站消息 id：同一条消息的创建 / 完成 / 恢复 / 失败广播只处理一次 */
  const unreadSeenRef = useRef<Set<string>>(new Set())

  const activeRef = useRef<string | null>(null)
  const byPeerRef = useRef<Record<string, ChatMessage[]>>({})
  const pagePeerRef = useRef<string | null>(null)
  const loadingPageRef = useRef(false)
  /** 已在本次会话加载过初始页的设备：重复进入同一设备时不再重复请求 get_history_page */
  const initialLoadedPeerRef = useRef<string | null>(null)
  /** 被并发请求挡下的首页加载：当前请求结束后补发，避免切设备后首页丢失 */
  const pendingInitialRef = useRef<string | null>(null)
  /** 自引用：请求 finally 中补发首页时复用最新回调 */
  const loadPageRef = useRef<((peerId: string, beforeId: string | null, more: boolean) => void) | null>(
    null,
  )
  /** 实时上传/接收时按 batchId 累积消息，用于生成 file-grid 摘要 */
  const batchMessagesRef = useRef(new Map<string, Map<string, ChatMessage>>())
  /** 每个批次按 seq/ts 排好序的 id 缓存；仅当消息集合新增/删除时失效，状态更新直接复用 */
  const batchOrderCacheRef = useRef(new Map<string, string[]>())
  /** 正在自动重传的批次：状态事件可能早于摘要创建，生成摘要时补上标记 */
  const retryingBatchesRef = useRef(new Set<string>())
  /** 重传状态事件的本地时间：避免较早发出的摘要请求把新状态覆盖回去 */
  const retryingAtRef = useRef(new Map<string, number>())
  /** 已在界面上删除 / 取消的批次：先移除 UI，后端处理期间事件到达时不再把卡片加回来 */
  const [dismissedBatches] = useState(loadDismissedBatches)
  const dismissedBatchesRef = useRef(dismissedBatches)
  /** 最近一次渲染的批次摘要：对账时据此挑出仍在传输的批次 */
  const batchFilesRef = useRef<Record<string, BatchSummary>>({})

  useEffect(() => {
    batchFilesRef.current = batchFiles
  }, [batchFiles])

  // activeRef 由 openChat / closeChat 同步写入，作为进入会话防重入的唯一依据。
  // 不要再随 activePeerId state 反向覆盖：那会让 ref 在两次 openChat 之间被重置，
  // 使 openChat 的防重入闸失效，进入同一设备时 loadPage / inspect_files 各发两次。

  useEffect(() => {
    byPeerRef.current = byPeer
  }, [byPeer])

  /** 把实时消息写入批次摘要；历史摘要已有更大 total 时不回退 */
  const noteBatchMessages = useCallback((messages: ChatMessage[]) => {
    const touched = new Set<string>()
    for (const message of messages) {
      if (message.kind !== 'file' || !message.batchId) continue
      if (dismissedBatchesRef.current.has(message.batchId)) continue
      const known = batchFilesRef.current[message.batchId]
      const bulk = Boolean(known && known.total > BULK_BATCH_THRESHOLD)
      let map = batchMessagesRef.current.get(message.batchId)
      if (!map) {
        map = new Map()
        batchMessagesRef.current.set(message.batchId, map)
      }
      // bulk 批次不把海量明细塞进前端缓存：只维护预览中的 40 条状态
      if (bulk && !map.has(message.id) && map.size >= 40) {
        touched.add(message.batchId)
        continue
      }
      map.set(message.id, message)
      touched.add(message.batchId)
    }
    if (touched.size === 0) return

    setBatchFiles((prev) => {
      let next = prev
      for (const batchId of touched) {
        const map = batchMessagesRef.current.get(batchId)
        if (!map) continue
        const existing = prev[batchId]
        // bulk 批次：计数由后端 batch-summary 驱动，这里只同步预览中已有文件的状态
        if (existing && existing.total > BULK_BATCH_THRESHOLD) {
          let previewChanged = false
          const previewFiles = existing.previewFiles.map((file) => {
            const fresh = map.get(file.id)
            if (!fresh || fresh === file) return file
            previewChanged = true
            return fresh
          })
          if (previewChanged) {
            next = { ...next, [batchId]: { ...existing, previewFiles } }
          }
          continue
        }
        let collectionChanged = false
        if (existing) {
          for (const file of existing.previewFiles) {
            if (!map.has(file.id)) {
              map.set(file.id, file)
              collectionChanged = true
            }
          }
        }
        // 排序只依赖 seq/ts（消息创建后不变）。消息集合未变时复用缓存，
        // 避免每次进度追加消息都把整批上万条重新 sort 一次。
        let order = collectionChanged ? undefined : batchOrderCacheRef.current.get(batchId)
        if (!order || order.length !== map.size) {
          order = Array.from(map.values())
            .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
            .map((file) => file.id)
          batchOrderCacheRef.current.set(batchId, order)
        }
        // 一次遍历算完所有计数，替代此前的多次 filter/reduce
        let incoming = false
        let active = false
        let announcedMax = 0
        let doneKnown = 0
        let failedKnown = 0
        let missingKnown = 0
        let abandonedKnown = 0
        let canceledKnown = 0
        let pausedKnown = 0
        let networkPausedKnown = 0
        let pendingKnown = 0
        let transferredKnown = 0
        let totalBytesKnown = 0
        let firstBatchName: string | null = null
        for (const id of order) {
          const file = map.get(id)
          if (!file) continue
          if (file.direction === 'in') incoming = true
          if (
            file.status !== 'done' &&
            file.status !== 'failed' &&
            file.status !== 'missing' &&
            file.status !== 'abandoned' &&
            file.status !== 'canceled'
          ) {
            active = true
          }
          if (file.batchTotal) announcedMax = Math.max(announcedMax, file.batchTotal)
          switch (file.status) {
            case 'done': doneKnown += 1; break
            case 'failed': failedKnown += 1; break
            case 'missing': missingKnown += 1; break
            case 'abandoned': abandonedKnown += 1; break
            case 'canceled': canceledKnown += 1; break
            case 'paused':
              if (file.pauseReason === 'network') networkPausedKnown += 1
              else pausedKnown += 1
              break
            case 'pending': pendingKnown += 1; break
          }
          transferredKnown += Math.min(file.transferred ?? 0, file.fileSize ?? 0)
          totalBytesKnown += file.fileSize ?? 0
          if (!firstBatchName && file.batchName) firstBatchName = file.batchName
        }
        const retrying = retryingBatchesRef.current.has(batchId)
        // 发送端下发的批次总数让接收端在收齐前也能显示正确总数；
        // 整批都结束后回落到实际条数，避免删掉个别文件后总数不缩；
        // 自动重传 / 入站批次未收齐时必须保住下发总数，否则接收端会把没到的文件当成已完成
        const announced = incoming || active || retrying ? announcedMax : 0
        const total = Math.max(order.length, announced, existing?.total ?? 0)
        if (total <= 1) continue
        const previewFiles = order.slice(0, 40).map((id) => map.get(id)!).filter(Boolean)
        // 已知消息覆盖整批时精确统计；历史上只加载了预览文件时保留原完成数，避免回退
        const done = order.length >= total ? doneKnown : Math.max(existing?.done ?? 0, doneKnown)
        const failed =
          order.length >= total ? failedKnown : Math.max(existing?.failed ?? 0, failedKnown)
        const missing =
          order.length >= total ? missingKnown : Math.max(existing?.missing ?? 0, missingKnown)
        const abandoned =
          order.length >= total ? abandonedKnown : Math.max(existing?.abandoned ?? 0, abandonedKnown)
        const canceled =
          order.length >= total
            ? canceledKnown
            : Math.max(existing?.canceled ?? 0, canceledKnown)
        // 暂停文件可能全部落在预览之外（前 40 个已完成），单独统计让卡片能显示暂停态
        const paused =
          order.length >= total ? pausedKnown : Math.max(existing?.paused ?? 0, pausedKnown)
        const networkPaused =
          order.length >= total
            ? networkPausedKnown
            : Math.max(existing?.networkPaused ?? 0, networkPausedKnown)
        // 整批消息都已加载时才统计字节与待发数，避免分页快照下数值不完整
        const full = order.length >= total
        const pendingCount = full ? pendingKnown : existing?.pending
        const transferredBytes = full ? transferredKnown : existing?.transferred
        // 入站批次的文件是陆续到达的，未收齐时也要把已知文件大小累计出来，卡片才能显示总大小
        const totalBytes = full
          ? totalBytesKnown
          : Math.max(existing?.totalBytes ?? 0, totalBytesKnown)
        const batchName = existing?.batchName ?? firstBatchName
        // 已知消息覆盖整批时直接从消息明细生成失败列表，否则沿用后端摘要里的明细
        const failedFiles: BatchFailedFile[] =
          order.length >= total
            ? order
                .map((id) => map.get(id))
                .filter((file): file is ChatMessage => file?.status === 'failed')
                .map((file) => ({
                  id: file.id,
                  fileName: file.fileName ?? null,
                  fileSize: file.fileSize ?? null,
                  filePath: file.filePath ?? null,
                  errorMessage: file.errorMessage ?? null,
                }))
            : existing?.failedFiles ?? []
        // 进度和状态也要参与比较，否则同一批文件的后续更新会被当作“没变化”丢弃
        const unchanged =
          existing &&
          existing.total === total &&
          (existing.done ?? 0) === done &&
          (existing.failed ?? 0) === failed &&
          (existing.missing ?? 0) === missing &&
          (existing.abandoned ?? 0) === abandoned &&
          (existing.canceled ?? 0) === canceled &&
          (existing.paused ?? 0) === paused &&
          (existing.networkPaused ?? 0) === networkPaused &&
          (existing.pending ?? 0) === (pendingCount ?? 0) &&
          (existing.transferred ?? 0) === (transferredBytes ?? 0) &&
          (existing.totalBytes ?? 0) === (totalBytes ?? 0) &&
          Boolean(existing.retrying) === retrying &&
          (existing.batchName ?? null) === batchName &&
          sameFailedFiles(existing.failedFiles ?? [], failedFiles) &&
          existing.previewFiles.length === previewFiles.length &&
          existing.previewFiles.every((file, index) => {
            const fresh = previewFiles[index]
            return (
              file.id === fresh.id &&
              file.status === fresh.status &&
              (file.transferred ?? 0) === (fresh.transferred ?? 0)
            )
          })
        if (unchanged) continue
        next = {
          ...next,
          [batchId]: {
            batchId,
            batchName,
            total,
            done,
            failed,
            missing,
            abandoned,
            canceled,
            paused,
            networkPaused,
            pending: pendingCount,
            transferred: transferredBytes,
            totalBytes,
            retrying,
            failedFiles,
            previewFiles,
          },
        }
      }
      return next
    })
  }, [])

  /** 未完成批次向后端对账：本地摘要从分页快照继承完成数时，事件一漏就会一直停在未完成 */
  const refreshBatchSummaries = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return
    let summaries: BatchSummary[]
    try {
      summaries = await api.getBatchSummaries(ids)
    } catch {
      return
    }
    if (summaries.length === 0) return
    const terminal = (status?: string) =>
      status === 'done' || status === 'failed' || status === 'missing' ||
      status === 'abandoned' || status === 'canceled'
    setBatchFiles((prev) => {
      let next = prev
      for (const summary of summaries) {
        const current = prev[summary.batchId]
        if (!current) continue
        // 后端摘要可能由更早的请求返回：本地刚收到重传事件时先保留，避免卡片闪回九宫格
        const localRetrying =
          retryingBatchesRef.current.has(summary.batchId) &&
          performance.now() - (retryingAtRef.current.get(summary.batchId) ?? 0) < 5_000
        const retrying = Boolean(summary.retrying) || localRetrying
        if (retrying) {
          retryingBatchesRef.current.add(summary.batchId)
          if (summary.retrying) {
            retryingAtRef.current.set(summary.batchId, performance.now())
          }
        } else {
          retryingBatchesRef.current.delete(summary.batchId)
          retryingAtRef.current.delete(summary.batchId)
        }
        const map = batchMessagesRef.current.get(summary.batchId)
        const merged = new Map<string, ChatMessage>()
        for (const file of summary.previewFiles) merged.set(file.id, file)
        for (const file of current.previewFiles) {
          const fresh = merged.get(file.id)
          // 后端已终态、本地还停在传输中：以后端为准，避免漏事件后单个文件一直转圈
          if (fresh && terminal(fresh.status) && !terminal(file.status)) {
            map?.set(fresh.id, fresh)
            merged.set(fresh.id, fresh)
            continue
          }
          merged.set(file.id, file)
        }
        const previewFiles = Array.from(merged.values())
          .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
          .slice(0, 40)
        next = {
          ...next,
          [summary.batchId]: {
            ...summary,
            batchName: summary.batchName ?? current.batchName ?? null,
            // 后端快照可能早于本地事件：已累计出的文件大小不能被旧快照改小
            totalBytes: Math.max(summary.totalBytes ?? 0, current.totalBytes ?? 0),
            // 整批计数以后端为准，预览文件保留本地的实时进度
            previewFiles,
            retrying,
          },
        }
      }
      return next
    })
  }, [])

  /** 未完成批次按是否有实际进展分档对账；整批结束后键值变化，自动停止 */
  const unfinishedBatches = Object.entries(batchFiles).filter(([, batch]) =>
    batch.retrying ||
    (batch.done ?? 0) + (batch.failed ?? 0) + (batch.missing ?? 0) +
      (batch.abandoned ?? 0) + (batch.canceled ?? 0) < batch.total,
  )
  // 只有整批都停住才降频：单文件暂停不影响同批其他文件继续传输；
  // 网络暂停随时可能恢复，retrying 批次仍需高频对账
  const isPausedOnly = ([, batch]: [string, BatchSummary]) => {
    if (batch.retrying || (batch.networkPaused ?? 0) > 0 || (batch.paused ?? 0) === 0) {
      return false
    }
    const settled = (batch.done ?? 0) + (batch.failed ?? 0) + (batch.missing ?? 0) +
      (batch.abandoned ?? 0) + (batch.canceled ?? 0)
    return settled + (batch.paused ?? 0) >= batch.total
  }
  const activeBatchKey = unfinishedBatches
    .filter((entry) => !isPausedOnly(entry))
    .map(([batchId]) => batchId)
    .sort()
    .join('|')
  const pausedBatchKey = unfinishedBatches
    .filter(isPausedOnly)
    .map(([batchId]) => batchId)
    .sort()
    .join('|')

  useEffect(() => {
    if (!activePeerId || !activeBatchKey) return
    const ids = activeBatchKey.split('|').filter(Boolean)
    let disposed = false
    let timer = 0
    const tick = () => {
      void refreshBatchSummaries(ids).finally(() => {
        if (!disposed) timer = window.setTimeout(tick, BATCH_SUMMARY_REFRESH_MS)
      })
    }
    timer = window.setTimeout(tick, BATCH_SUMMARY_REFRESH_MS)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [activePeerId, activeBatchKey, refreshBatchSummaries])

  useEffect(() => {
    if (!activePeerId || !pausedBatchKey) return
    const ids = pausedBatchKey.split('|').filter(Boolean)
    let disposed = false
    let timer = 0
    const tick = () => {
      void refreshBatchSummaries(ids).finally(() => {
        if (!disposed) timer = window.setTimeout(tick, PAUSED_BATCH_SUMMARY_REFRESH_MS)
      })
    }
    timer = window.setTimeout(tick, PAUSED_BATCH_SUMMARY_REFRESH_MS)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [activePeerId, pausedBatchKey, refreshBatchSummaries])

  const upsertMessage = useCallback((message: ChatMessage) => {
    // 本地已删除 / 取消的批次：后端随后回传的状态不再把卡片加回来
    if (message.batchId && dismissedBatchesRef.current.has(message.batchId)) return
    setByPeer((prev) => ({
      ...prev,
      [message.peerId]: mergeMessage(prev[message.peerId], message),
    }))
    if (message.peerId === activeRef.current) {
      setChatMessages((prev) => mergeMessage(prev, message))
    }
    noteBatchMessages([message])
  }, [noteBatchMessages])

  /** 合并创建时的消息快照：本地已是终态（done/failed）时保留状态，只补全后端回传的路径 */
  const upsertSnapshot = useCallback((message: ChatMessage) => {
    if (message.batchId && dismissedBatchesRef.current.has(message.batchId)) return
    const apply = (list?: ChatMessage[]) => {
      const current = list?.find((item) => item.id === message.id)
      if (current && (current.status === 'done' || current.status === 'failed')) {
        return mergeMessage(list, keepTerminalFields(current, message))
      }
      return mergeMessage(list, message)
    }
    setByPeer((prev) => ({
      ...prev,
      [message.peerId]: apply(prev[message.peerId]) ?? [],
    }))
    if (message.peerId === activeRef.current) {
      setChatMessages((prev) => apply(prev) ?? prev)
    }
    noteBatchMessages([message])
  }, [noteBatchMessages])

  /** 批量合并创建时的消息快照：一次 setState 处理整批，避免上千文件逐条更新 */
  const upsertSnapshots = useCallback((messages: ChatMessage[]) => {
    if (messages.length === 0) return
    // 已本地删除 / 取消的批次不再合并，避免卡片重新出现
    const dismissed = dismissedBatchesRef.current
    if (dismissed.size > 0) {
      messages = messages.filter((message) => !message.batchId || !dismissed.has(message.batchId))
      if (messages.length === 0) return
    }
    const groups = new Map<string, ChatMessage[]>()
    for (const message of messages) {
      const list = groups.get(message.peerId)
      if (list) list.push(message)
      else groups.set(message.peerId, [message])
    }
    setByPeer((prev) => {
      let next = prev
      for (const [peerId, batch] of groups) {
        const current = next[peerId]
        const byId = new Map(current?.map((item) => [item.id, item]) ?? [])
        const merged = batch.map((item) => {
          const existing = byId.get(item.id)
          if (existing && (existing.status === 'done' || existing.status === 'failed')) {
            return keepTerminalFields(existing, item)
          }
          return item
        })
        next = { ...next, [peerId]: mergeMessages(current, merged) }
      }
      return next
    })
    const active = activeRef.current
    const activeBatch = active ? groups.get(active) : undefined
    if (activeBatch) {
      setChatMessages((prev) => {
        const byId = new Map(prev.map((item) => [item.id, item]))
        const merged = activeBatch.map((item) => {
          const existing = byId.get(item.id)
          if (existing && (existing.status === 'done' || existing.status === 'failed')) {
            return keepTerminalFields(existing, item)
          }
          return item
        })
        return mergeMessages(prev, merged)
      })
    }
    noteBatchMessages(messages)
  }, [noteBatchMessages])

  /**
   * 入站消息是否计未读：
   * - 同一条消息只处理一次，完成 / 恢复 / 扫描重播等状态更新不重复计数
   * - 本次运行开始前创建的历史消息不计（启动恢复、扫描把旧消息改失败等）
   * - 当前正停留在该会话时不计（进入会话即视为已读）
   */
  const shouldCountUnread = useCallback((message: ChatMessage) => {
    if (message.direction !== 'in') return false
    if (unreadSeenRef.current.has(message.id)) return false
    unreadSeenRef.current.add(message.id)
    if (message.ts < sessionStartedAt.current) return false
    return activeRef.current !== message.peerId
  }, [])

  const handleIncoming = useCallback(
    (message: ChatMessage) => {
      upsertMessage(message)
      if (!shouldCountUnread(message)) return
      setUnread((prev) => ({ ...prev, [message.peerId]: (prev[message.peerId] ?? 0) + 1 }))
    },
    [upsertMessage, shouldCountUnread],
  )

  /** 批量入站/出站消息：一次 setState 合并整批，避免上万文件逐条触发重渲染 */
  const handleIncomingBatch = useCallback(
    (batch: ChatMessage[]) => {
      if (batch.length === 0) return
      upsertSnapshots(batch)
      const counts: Record<string, number> = {}
      for (const message of batch) {
        if (!shouldCountUnread(message)) continue
        counts[message.peerId] = (counts[message.peerId] ?? 0) + 1
      }
      if (Object.keys(counts).length === 0) return
      setUnread((prev) => {
        const next = { ...prev }
        for (const [peerId, count] of Object.entries(counts)) {
          next[peerId] = (next[peerId] ?? 0) + count
        }
        return next
      })
    },
    [upsertSnapshots, shouldCountUnread],
  )

  const pendingTransfersRef = useRef(new Map<string, TransferEvent>())
  const transferFrameRef = useRef<number | null>(null)
  /** 上次 flush 的时间：进度事件按 RAF 到达时批量合并太频繁，大列表全量拷贝按最小间隔节流 */
  const lastFlushAtRef = useRef(0)
  /** 摘要进度同步节流时间，避免大批量传输时逐帧重算整个批次 */
  const batchSyncAtRef = useRef(0)

  /** 把一帧/一个节流窗口内累积的进度事件合并成一次状态更新 */
  const flushTransfers = useCallback(() => {
    transferFrameRef.current = null
    lastFlushAtRef.current = performance.now()
    const pending = pendingTransfersRef.current
    if (pending.size === 0) return
    pendingTransfersRef.current = new Map()
    const updates = Array.from(pending.values())
    // 按 peer 归并进度：重新显示窗口时可能积压上千条进度，
    // 必须每个 peer 只遍历一次消息列表，避免 O(积压数 × 消息数)
    const peerUpdates = new Map<string, Map<string, TransferEvent>>()
    for (const transfer of updates) {
      let group = peerUpdates.get(transfer.peerId)
      if (!group) {
        group = new Map()
        peerUpdates.set(transfer.peerId, group)
      }
      group.set(transfer.id, transfer)
    }
    // 批次摘要复用同一份按 peer 的消息索引，避免逐条重建
    const peerSources = new Map<string, Map<string, ChatMessage>>()
    for (const peerId of peerUpdates.keys()) {
      peerSources.set(
        peerId,
        new Map((byPeerRef.current[peerId] ?? []).map((item) => [item.id, item])),
      )
    }
    setByPeer((prev) => {
      let next = prev
      for (const [peerId, group] of peerUpdates) {
        const list = prev[peerId]
        if (!list) continue
        let changed = false
        const updated = list.map((item) => {
          const transfer = group.get(item.id)
          if (!transfer) return item
          changed = true
          return {
            ...item,
            transferred: transfer.transferred,
            fileSize: item.fileSize ?? transfer.size,
            status: transfer.status as ChatMessage['status'],
          }
        })
        if (changed) next = { ...next, [peerId]: updated }
      }
      return next
    })
    // 进度同步进批次摘要：宫格和文件弹层都以摘要为渲染源，不能只更新聊天消息
    const now = performance.now()
    const terminalUpdate = updates.some(
      (transfer) => transfer.status !== 'sending' && transfer.status !== 'receiving',
    )
    if (terminalUpdate || now - batchSyncAtRef.current >= BATCH_SUMMARY_SYNC_MS) {
      batchSyncAtRef.current = now
      const batchUpdates: ChatMessage[] = []
      for (const [peerId, group] of peerUpdates) {
        const index = peerSources.get(peerId)
        for (const transfer of group.values()) {
          const source = index?.get(transfer.id)
          if (!source?.batchId) continue
          batchUpdates.push({
            ...source,
            transferred: transfer.transferred,
            fileSize: source.fileSize ?? transfer.size,
            status: transfer.status as ChatMessage['status'],
          })
        }
      }
      if (batchUpdates.length > 0) noteBatchMessages(batchUpdates)
    }
    const active = activeRef.current
    if (!active) return
    const activeGroup = peerUpdates.get(active)
    if (!activeGroup || activeGroup.size === 0) return
    setChatMessages((prev) => {
      let changed = false
      const updated = prev.map((item) => {
        const transfer = activeGroup.get(item.id)
        if (!transfer) return item
        changed = true
        return {
          ...item,
          transferred: transfer.transferred,
          fileSize: item.fileSize ?? transfer.size,
          status: transfer.status as ChatMessage['status'],
        }
      })
      return changed ? updated : prev
    })
  }, [noteBatchMessages])

  /** 进度状态更新的最小间隔：进度事件最高每帧都到，上万文件的会话每帧全量拷贝会把主线程打满 */
  const TRANSFER_FLUSH_MIN_MS = 100

  const scheduleFlush = useCallback(() => {
    if (transferFrameRef.current !== null) return
    const wait = Math.max(0, TRANSFER_FLUSH_MIN_MS - (performance.now() - lastFlushAtRef.current))
    transferFrameRef.current = window.setTimeout(() => flushTransfers(), wait)
  }, [flushTransfers])

  const handleTransfer = useCallback(
    (transfer: TransferEvent) => {
      pendingTransfersRef.current.set(transfer.id, transfer)
      scheduleFlush()
    },
    [scheduleFlush],
  )

  /** 批量进度事件：后端已按批下发，合并后一次 flush */
  const handleTransfers = useCallback(
    (transfers: TransferEvent[]) => {
      if (transfers.length === 0) return
      for (const transfer of transfers) {
        pendingTransfersRef.current.set(transfer.id, transfer)
      }
      scheduleFlush()
    },
    [scheduleFlush],
  )

  const handleRemovedMany = useCallback((ids: string[]) => {
    if (ids.length === 0) return
    const removed = new Set(ids)
    setByPeer((prev) => {
      const next: typeof prev = {}
      let changed = false
      for (const [peerId, list] of Object.entries(prev)) {
        const filtered = list.filter((message) => !removed.has(message.id))
        if (filtered.length !== list.length) changed = true
        next[peerId] = filtered
      }
      return changed ? next : prev
    })
    setChatMessages((prev) => {
      const filtered = prev.filter((message) => !removed.has(message.id))
      return filtered.length === prev.length ? prev : filtered
    })
    // 批次缓存里一并清掉被删除的消息，并记录各批次减少的总数与完成数
    const removedByBatch = new Map<string, { count: number; done: number }>()
    for (const [batchId, map] of batchMessagesRef.current) {
      let count = 0
      let doneCount = 0
      for (const id of removed) {
        const message = map.get(id)
        if (!message) continue
        if (message.status === 'done') doneCount += 1
        map.delete(id)
        count += 1
      }
      if (count > 0) {
        removedByBatch.set(batchId, { count, done: doneCount })
        batchOrderCacheRef.current.delete(batchId)
      }
    }
    setBatchFiles((prev) => {
      let changed = false
      const next: typeof prev = {}
      for (const [batchId, summary] of Object.entries(prev)) {
        const previewFiles = summary.previewFiles.filter((file) => !removed.has(file.id))
        const removedInfo = removedByBatch.get(batchId)
        if (removedInfo) {
          changed = true
          const total = Math.max(0, summary.total - removedInfo.count)
          const done = Math.max(0, (summary.done ?? 0) - removedInfo.done)
          if (total > 1 && previewFiles.length > 0) {
            next[batchId] = { ...summary, total, done, previewFiles }
          }
          continue
        }
        next[batchId] = summary
      }
      return changed ? next : prev
    })
    refreshFavorites()
  }, [refreshFavorites])

  const handleRemoved = useCallback(
    (id: string) => handleRemovedMany([id]),
    [handleRemovedMany],
  )

  /** 批次整体删除时直接移除摘要，避免只按预览计数留下空宫格 */
  const handleBatchRemoved = useCallback((batchId: string) => {
    if (!batchId) return
    batchMessagesRef.current.delete(batchId)
    batchOrderCacheRef.current.delete(batchId)
    retryingBatchesRef.current.delete(batchId)
    retryingAtRef.current.delete(batchId)
    setBatchFiles((prev) => {
      if (!(batchId in prev)) return prev
      const next = { ...prev }
      delete next[batchId]
      return next
    })
  }, [])

  /** 批次自动重传状态变化：重传期间保持传输卡片，结束后再落九宫格 */
  const handleBatchRetrying = useCallback(({ batchId, retrying }: BatchRetryingEvent) => {
    if (!batchId) return
    // 批次已从界面删除 / 取消：重传标记不再参与展示
    if (dismissedBatchesRef.current.has(batchId)) return
    if (retrying) {
      retryingBatchesRef.current.add(batchId)
      retryingAtRef.current.set(batchId, performance.now())
    } else {
      retryingBatchesRef.current.delete(batchId)
      retryingAtRef.current.delete(batchId)
    }
    setBatchFiles((prev) => {
      const current = prev[batchId]
      if (!current || Boolean(current.retrying) === retrying) return prev
      return { ...prev, [batchId]: { ...current, retrying } }
    })
  }, [])

  /**
   * bulk 批次摘要事件：直接更新 batchFiles（含前 40 条预览与整批计数）。
   * 当前列表还没有该批消息时，把预览作为占位合并进 byPeer / chatMessages 一次。
   */
  const applyBatchSummary = useCallback((summary: BatchSummary) => {
    const batchId = summary.batchId
    if (!batchId || dismissedBatchesRef.current.has(batchId)) return
    // 本地刚收到重传事件时保持 retrying，避免旧摘要把卡片闪回九宫格
    const localRetrying =
      retryingBatchesRef.current.has(batchId) &&
      performance.now() - (retryingAtRef.current.get(batchId) ?? 0) < 5_000
    const retrying = Boolean(summary.retrying) || localRetrying
    if (retrying) {
      retryingBatchesRef.current.add(batchId)
      if (summary.retrying) retryingAtRef.current.set(batchId, performance.now())
    } else {
      retryingBatchesRef.current.delete(batchId)
      retryingAtRef.current.delete(batchId)
    }
    setBatchFiles((prev) => {
      const current = prev[batchId]
      const nextSummary: BatchSummary = {
        ...summary,
        batchName: summary.batchName ?? current?.batchName ?? null,
        peerId: summary.peerId || current?.peerId,
        peerName: summary.peerName || current?.peerName,
        direction: summary.direction || current?.direction,
        ts: summary.ts || current?.ts,
        seq: summary.seq || current?.seq,
        senderTs: summary.senderTs || current?.senderTs,
        elapsedMs: summary.elapsedMs ?? current?.elapsedMs,
        // 后端快照可能早于本地已累计大小，取较大值避免总大小回退
        totalBytes: Math.max(summary.totalBytes ?? 0, current?.totalBytes ?? 0),
        retrying,
      }
      const nextFailedFiles = nextSummary.failedFiles ?? []
      const unchanged =
        current &&
        current.total === nextSummary.total &&
        (current.done ?? 0) === (nextSummary.done ?? 0) &&
        (current.failed ?? 0) === (nextSummary.failed ?? 0) &&
        (current.missing ?? 0) === (nextSummary.missing ?? 0) &&
        (current.abandoned ?? 0) === (nextSummary.abandoned ?? 0) &&
        (current.canceled ?? 0) === (nextSummary.canceled ?? 0) &&
        (current.paused ?? 0) === (nextSummary.paused ?? 0) &&
        (current.networkPaused ?? 0) === (nextSummary.networkPaused ?? 0) &&
        (current.pending ?? 0) === (nextSummary.pending ?? 0) &&
        (current.transferred ?? 0) === (nextSummary.transferred ?? 0) &&
        (current.totalBytes ?? 0) === (nextSummary.totalBytes ?? 0) &&
        Boolean(current.retrying) === retrying &&
        Boolean(current.scanning) === Boolean(nextSummary.scanning) &&
        (current.elapsedMs ?? 0) === (nextSummary.elapsedMs ?? 0) &&
        (current.peerId ?? '') === (nextSummary.peerId ?? '') &&
        (current.direction ?? '') === (nextSummary.direction ?? '') &&
        sameFailedFiles(current.failedFiles ?? [], nextFailedFiles) &&
        current.previewFiles.length === nextSummary.previewFiles.length &&
        current.previewFiles.every((file, index) => {
          const fresh = nextSummary.previewFiles[index]
          return (
            file.id === fresh.id &&
            file.status === fresh.status &&
            (file.transferred ?? 0) === (fresh.transferred ?? 0)
          )
        })
      return unchanged ? prev : { ...prev, [batchId]: nextSummary }
    })
    const preview = summary.previewFiles
    if (preview.length === 0) return
    // 批次消息缓存只保留预览集合，避免把几十万明细塞给前端
    const cached = batchMessagesRef.current.get(batchId)
    if (!cached) {
      batchMessagesRef.current.set(batchId, new Map(preview.map((item) => [item.id, item])))
    } else if (cached.size < 40) {
      for (const item of preview) {
        if (!cached.has(item.id)) cached.set(item.id, item)
      }
    }
    const first = preview[0]
    setByPeer((prev) => {
      const list = prev[first.peerId]
      if (list?.some((message) => message.batchId === batchId)) return prev
      return { ...prev, [first.peerId]: mergeMessages(list, preview) }
    })
    if (activeRef.current === first.peerId) {
      setChatMessages((prev) =>
        prev.some((message) => message.batchId === batchId) ? prev : mergeMessages(prev, preview),
      )
    }
  }, [])

  const handleCleared = useCallback(
    ({ peerId, messages }: MessagesClearedEvent) => {
      setByPeer((prev) => {
        if (messages.length === 0) {
          if (!(peerId in prev)) return prev
          const next = { ...prev }
          delete next[peerId]
          return next
        }
        return { ...prev, [peerId]: messages }
      })
      setUnread((prev) => (prev[peerId] ? { ...prev, [peerId]: 0 } : prev))
      clearNotices(peerId)
      batchMessagesRef.current.clear()
      batchOrderCacheRef.current.clear()
      retryingBatchesRef.current.clear()
      retryingAtRef.current.clear()
      dismissedBatchesRef.current.clear()
      saveDismissedBatches(dismissedBatchesRef.current)
      setBatchFiles({})
      if (activeRef.current === peerId) {
        setChatMessages(messages)
        setHasMore(false)
        setLoadFailed(false)
      }
      refreshFavorites()
    },
    [clearNotices, refreshFavorites],
  )

  const loadPage = useCallback(
    async (peerId: string, beforeId: string | null, more: boolean) => {
      if (isShadowPeer(peerId)) return
      if (pagePeerRef.current !== peerId) return
      // 初始页幂等：同一设备的首页只请求一次；重复触发（重复进入 / 事件竞态）直接忽略。
      // 翻页（more=true）带不同 beforeId，不受此限制。
      if (!more && initialLoadedPeerRef.current === peerId) return
      // 上一条请求未结束时记下被挡下的首页，结束后补发，避免切设备后首页丢失。
      if (loadingPageRef.current) {
        if (!more) pendingInitialRef.current = peerId
        return
      }
      loadingPageRef.current = true
      setLoadingMore(true)
      setLoadFailed(false)
      try {
        const page = await api.getHistoryPage(peerId, beforeId, PAGE_SIZE)
        if (pagePeerRef.current !== peerId) return
        // 已在界面上删除 / 取消的批次不再从历史分页里带回来
        const dismissed = dismissedBatchesRef.current
        const pageBatches =
          dismissed.size > 0
            ? page.batches.filter((batch) => !dismissed.has(batch.batchId))
            : page.batches
        const pageMessages =
          dismissed.size > 0
            ? page.messages.filter(
                (message) => !message.batchId || !dismissed.has(message.batchId),
              )
            : page.messages
        if (pageBatches.length > 0) {
          setBatchFiles((prev) => {
            let next = prev
            for (const batch of pageBatches) {
              const map = batchMessagesRef.current.get(batch.batchId) ?? new Map()
              for (const file of batch.previewFiles) map.set(file.id, file)
              batchMessagesRef.current.set(batch.batchId, map)
              batchOrderCacheRef.current.delete(batch.batchId)
              if (batch.retrying) {
                retryingBatchesRef.current.add(batch.batchId)
                retryingAtRef.current.set(batch.batchId, performance.now())
              } else if (
                !(
                  retryingBatchesRef.current.has(batch.batchId) &&
                  performance.now() -
                    (retryingAtRef.current.get(batch.batchId) ?? 0) <
                    5_000
                )
              ) {
                retryingBatchesRef.current.delete(batch.batchId)
                retryingAtRef.current.delete(batch.batchId)
              }
              if (!next[batch.batchId]) next = { ...next, [batch.batchId]: batch }
            }
            return next
          })
        }
        // 首页也按 id 合并：请求在途期间到达的实时消息不能被整表替换掉。
        setChatMessages((prev) => mergeMessages(prev, pageMessages))
        setHasMore(page.hasMore)
        setLoadFailed(false)
        if (!more) initialLoadedPeerRef.current = peerId
      } catch (err) {
        if (pagePeerRef.current === peerId) {
          setLoadFailed(true)
          showToast(String(err))
        }
      } finally {
        loadingPageRef.current = false
        setLoadingMore(false)
        const pending = pendingInitialRef.current
        pendingInitialRef.current = null
        if (pending && pending === pagePeerRef.current && initialLoadedPeerRef.current !== pending) {
          loadPageRef.current?.(pending, null, false)
        }
      }
    },
    [showToast],
  )
  useEffect(() => {
    loadPageRef.current = (peerId, beforeId, more) => {
      void loadPage(peerId, beforeId, more)
    }
  }, [loadPage])

  const loadMoreMessages = useCallback((): boolean => {
    const peerId = activeRef.current
    if (!peerId || loadingPageRef.current) return false
    if (!hasMore) {
      // 首页失败后由按钮承担重试入口，即使期间已经收到实时消息也要补拉历史。
      if (!loadFailed) return false
      initialLoadedPeerRef.current = null
      void loadPage(peerId, null, false)
      return true
    }
    const oldest = chatMessages[0]
    if (!oldest) return false
    // file-grid 的预览文件已由摘要提供，用该批次最早的预览文件做游标，跳过整张宫格
    const batch = oldest.batchId ? batchFiles[oldest.batchId] : undefined
    const beforeId = batch && batch.previewFiles.length > 0 ? batch.previewFiles[0].id : oldest.id
    void loadPage(peerId, beforeId, true)
    return true
  }, [batchFiles, chatMessages, hasMore, loadFailed, loadPage])

  const openChat = useCallback(
    (peerId: string) => {
      // 进入会话即视为已读：即使当前已停留在这个会话也要清零一次，避免残留未读
      setUnread((prev) => (prev[peerId] ? { ...prev, [peerId]: 0 } : prev))
      if (activeRef.current === peerId) return
      // 立即同步活动会话，避免切换瞬间到达的消息仍按"不在会话中"计未读
      activeRef.current = peerId
      setActivePeerId(peerId)
      pagePeerRef.current = peerId
      // 侧边栏切换不经过 closeChat，这里必须重置首页幂等标记，否则二次进入同一设备会被跳过。
      initialLoadedPeerRef.current = null
      pendingInitialRef.current = null
      setLoadFailed(false)
      setDropRequest(null)
      batchMessagesRef.current.clear()
      batchOrderCacheRef.current.clear()
      setBatchFiles({})
      if (isShadowPeer(peerId)) {
        setChatMessages(loadShadowMessages(peerId))
        setHasMore(false)
        return
      }
      setChatMessages([])
      setHasMore(false)
      void loadPage(peerId, null, false)
    },
    [loadPage, setDropRequest],
  )

  const closeChat = useCallback(() => {
    activeRef.current = null
    pagePeerRef.current = null
    initialLoadedPeerRef.current = null
    pendingInitialRef.current = null
    setLoadFailed(false)
    setActivePeerId(null)
    setChatMessages([])
    setHasMore(false)
    setDropRequest(null)
    batchMessagesRef.current.clear()
    setBatchFiles({})
  }, [setDropRequest])

  const markDeleting = useCallback((ids: string[], deleting: boolean) => {
    if (ids.length === 0) return
    setDeletingIds((prev) => {
      const next = new Set(prev)
      for (const id of ids) {
        if (deleting) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }, [])

  const markBatchDeleting = useCallback((batchId: string, deleting: boolean) => {
    setDeletingBatchIds((prev) => {
      const next = new Set(prev)
      if (deleting) next.add(batchId)
      else next.delete(batchId)
      return next
    })
  }, [])

  /** 接收端删除文件前统一确认；recall（发送端撤回）与无接收文件时直接放行 */
  const confirmIncomingDelete = useCallback(
    async (
      messages: ChatMessage[],
      recall: boolean,
    ): Promise<{ proceed: boolean; deleteFile: boolean }> => {
      if (recall || !hasIncomingFile(messages)) return { proceed: true, deleteFile: false }
      const result = await requestDeleteConfirm(t('ui.confirmDelete'), { showDeleteFile: true })
      return { proceed: result.confirmed, deleteFile: result.deleteFile }
    },
    [],
  )

  const deleteMessage = useCallback(
    async (id: string, peerId: string, recall: boolean) => {
      if (isShadowPeer(peerId)) {
        saveShadowMessages(
          peerId,
          loadShadowMessages(peerId).filter((message) => message.id !== id),
        )
        handleRemoved(id)
        return
      }
      const target =
        (byPeerRef.current[peerId] ?? []).find((message) => message.id === id) ??
        chatMessagesRef.current.find((message) => message.id === id)
      const decision = await confirmIncomingDelete(target ? [target] : [], recall)
      if (!decision.proceed) return
      markDeleting([id], true)
      try {
        await api.deleteMessage(id, peerId, recall, decision.deleteFile)
        // 事件可能晚于命令返回，这里兜底清理卡片，保证操作完成后卡片立即消失
        handleRemoved(id)
        // 回收站计数随之变化，只刷新标量摘要
        void refreshSummary()
      } catch (err) {
        showToast(String(err))
      } finally {
        markDeleting([id], false)
      }
    },
    [confirmIncomingDelete, handleRemoved, markDeleting, refreshSummary, showToast],
  )

  const deleteMessages = useCallback(
    async (ids: string[], peerId: string, recall: boolean) => {
      if (ids.length === 0) return
      if (isShadowPeer(peerId)) {
        const removed = new Set(ids)
        saveShadowMessages(
          peerId,
          loadShadowMessages(peerId).filter((message) => !removed.has(message.id)),
        )
        handleRemovedMany(ids)
        return
      }
      const idSet = new Set(ids)
      const removed = [...(byPeerRef.current[peerId] ?? []), ...chatMessagesRef.current].filter(
        (message) => idSet.has(message.id),
      )
      const decision = await confirmIncomingDelete(removed, recall)
      if (!decision.proceed) return
      markDeleting(ids, true)
      try {
        await api.deleteMessages(ids, peerId, recall, decision.deleteFile)
        // 事件可能晚于命令返回，这里兜底清理卡片
        handleRemovedMany(ids)
        void refreshSummary()
      } catch (err) {
        showToast(String(err))
      } finally {
        markDeleting(ids, false)
      }
    },
    [confirmIncomingDelete, handleRemovedMany, markDeleting, refreshSummary, showToast],
  )

  /**
   * 立即从界面移除整批文件（删除 / 取消）：先更新 UI，后端随后处理。
   * 返回撤销函数：后端拒绝时恢复现场，避免界面与真实历史不一致。
   */
  const dismissBatch = useCallback(
    (batchId: string, peerId: string) => {
      if (!batchId) return () => {}
      const removed = new Map<string, ChatMessage>()
      for (const [id, message] of batchMessagesRef.current.get(batchId) ?? []) {
        removed.set(id, message)
      }
      for (const message of byPeerRef.current[peerId] ?? []) {
        if (message.batchId === batchId) removed.set(message.id, message)
      }
      const summary = batchFilesRef.current[batchId]
      for (const file of summary?.previewFiles ?? []) removed.set(file.id, file)
      dismissedBatchesRef.current.add(batchId)
      saveDismissedBatches(dismissedBatchesRef.current)
      if (removed.size > 0) handleRemovedMany(Array.from(removed.keys()))
      handleBatchRemoved(batchId)
      // 分页加载但不在 byPeer / 摘要里的同批消息也一并移除
      setChatMessages((prev) => {
        const filtered = prev.filter((message) => message.batchId !== batchId)
        return filtered.length === prev.length ? prev : filtered
      })
      return () => {
        dismissedBatchesRef.current.delete(batchId)
        saveDismissedBatches(dismissedBatchesRef.current)
        if (summary) {
          setBatchFiles((prev) => ({ ...prev, [batchId]: summary }))
          const map = new Map<string, ChatMessage>()
          for (const file of summary.previewFiles) map.set(file.id, file)
          batchMessagesRef.current.set(batchId, map)
          batchOrderCacheRef.current.delete(batchId)
        }
        if (removed.size > 0) upsertSnapshots(Array.from(removed.values()))
      }
    },
    [handleBatchRemoved, handleRemovedMany, upsertSnapshots],
  )

  const deleteBatch = useCallback(
    async (batchId: string, peerId: string, recall: boolean) => {
      if (!batchId) return
      if (isShadowPeer(peerId)) {
        const current = loadShadowMessages(peerId)
        const removed = current.filter((message) => message.batchId === batchId)
        if (removed.length === 0) return
        saveShadowMessages(
          peerId,
          current.filter((message) => message.batchId !== batchId),
        )
        handleRemovedMany(removed.map((message) => message.id))
        handleBatchRemoved(batchId)
        return
      }
      const batchMessages = Array.from(batchMessagesRef.current.get(batchId)?.values() ?? [])
        .concat((byPeerRef.current[peerId] ?? []).filter((message) => message.batchId === batchId))
        .concat(chatMessagesRef.current.filter((message) => message.batchId === batchId))
      const decision = await confirmIncomingDelete(batchMessages, recall)
      if (!decision.proceed) return
      markBatchDeleting(batchId, true)
      try {
        await api.deleteBatch(batchId, recall, decision.deleteFile)
        // 事件可能晚于命令返回，这里兜底移除整批卡片
        dismissBatch(batchId, peerId)
        void refreshSummary()
      } catch (err) {
        showToast(String(err))
      } finally {
        markBatchDeleting(batchId, false)
      }
    },
    [
      confirmIncomingDelete,
      dismissBatch,
      handleBatchRemoved,
      handleRemovedMany,
      markBatchDeleting,
      refreshSummary,
      showToast,
    ],
  )

  const clearMessages = useCallback(
    async (peerId: string, folders?: ClearFolders) => {
      if (isShadowPeer(peerId)) {
        saveShadowMessages(peerId, [])
        handleCleared({ peerId, messages: [] })
        showToast(t('status.chatCleared'))
        return
      }
      try {
        // 清记录逻辑不变：保留收藏、删除的记录进回收站；勾选项只决定额外清哪些文件夹
        const remaining = await api.clearMessages(peerId, true, true)
        if (folders?.received || folders?.shared || folders?.cache) {
          await api.deletePeerFolder(
            peerId,
            folders?.received ?? false,
            folders?.shared ?? false,
            folders?.cache ?? false,
          )
        }
        handleCleared({ peerId, messages: remaining })
        void refreshSummary()
        showToast(t('status.chatCleared'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [handleCleared, refreshSummary, showToast],
  )

  const deleteOfflineConversation = useCallback(
    async (peerId: string, deleteFolder = false) => {
      try {
        const remaining = await api.clearMessages(peerId, false, true)
        if (deleteFolder) await api.deletePeerFolder(peerId, true, true, true)
        handleCleared({ peerId, messages: remaining })
        void refreshSummary()
        if (activeRef.current === peerId) closeChat()
        showToast(t('status.offlineChatDeleted'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [closeChat, handleCleared, refreshSummary, showToast],
  )

  /** 收藏列表：后端持久化收藏 + 本机影分身收藏 */
  const collectFavoriteFiles = useCallback(async () => {
    const backend = await api.getFavoriteFiles()
    const shadowFavorites = loadShadowPeers()
      .flatMap((peer) => loadShadowMessages(peer.id))
      .filter((message) => message.favorited)
    const ids = new Set(backend.map((message) => message.id))
    return [...backend, ...shadowFavorites.filter((message) => !ids.has(message.id))]
  }, [])

  const loadFavoriteFiles = useCallback(async () => {
    try {
      setFavoriteFiles(await collectFavoriteFiles())
    } catch (err) {
      showToast(String(err))
    }
  }, [collectFavoriteFiles, showToast])

  /** 扫描文件状态：把中断 / 长时间无进展的传输标记为失败 */
  const scanFileStatuses = useCallback(async () => {
    try {
      const files = await api.scanFileStatuses()
      if (files.length === 0) return
      // 一次合并整批扫描结果；逐条 upsert 在上万文件时是 O(n²)
      upsertSnapshots(files)
      refreshFavorites()
    } catch { /* 扫描失败时保持现状 */ }
  }, [upsertSnapshots, refreshFavorites])

  return {
    byPeer,
    chatMessages,
    hasMore,
    loadingMore,
    loadFailed,
    deletingIds,
    deletingBatchIds,
    favoriteFiles,
    batchFavorites,
    favoriteBatchIds,
    setBatchFavorites,
    setFavoriteBatchIds,
    loadBatchFavorites,
    summary,
    setSummary,
    refreshSummary,
    refreshFavorites,
    setFavoritesVisible,
    batchFiles,
    activePeerId,
    unread,
    activeRef,
    byPeerRef,
    setByPeer,
    setFavoriteFiles,
    upsertMessage,
    upsertSnapshot,
    upsertSnapshots,
    handleIncoming,
    handleIncomingBatch,
    handleTransfer,
    handleTransfers,
    handleRemoved,
    handleRemovedMany,
    handleBatchRemoved,
    handleBatchRetrying,
    applyBatchSummary,
    handleCleared,
    loadMoreMessages,
    openChat,
    closeChat,
    deleteMessage,
    deleteMessages,
    deleteBatch,
    dismissBatch,
    clearMessages,
    deleteOfflineConversation,
    collectFavoriteFiles,
    loadFavoriteFiles,
    scanFileStatuses,
  }
}
