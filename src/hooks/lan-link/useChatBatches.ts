import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'

import { api } from '../../lib/api'
import { BULK_BATCH_THRESHOLD } from '../../lib/constants'
import { mergeMessages } from '../../lib/conversations'
import type {
  BatchFailedFile,
  BatchRetryingEvent,
  BatchSummary,
  ChatMessage,
} from '../../types'
import { loadDismissedBatches, sameFailedFiles, saveDismissedBatches } from './chatMessageHelpers'

/** 传输中的批次向后端对账的间隔：事件漏收（中途进入会话）时卡片也能回到真实完成状态 */
const BATCH_SUMMARY_REFRESH_MS = 1500
/// 用户手动暂停的批次不会新增进度，低频对账即可
const PAUSED_BATCH_SUMMARY_REFRESH_MS = 10_000

interface ChatBatchesDeps {
  activePeerId: string | null
  activeRef: MutableRefObject<string | null>
  setByPeer: Dispatch<SetStateAction<Record<string, ChatMessage[]>>>
  setChatMessages: Dispatch<SetStateAction<ChatMessage[]>>
}

/** 批次摘要缓存、预览合并与对账；兼容 bulk 批次只保留预览明细 */
export function useChatBatches({
  activePeerId,
  activeRef,
  setByPeer,
  setChatMessages,
}: ChatBatchesDeps) {
  /** history page 携带的批次摘要，不参与聊天分页游标 */
  const [batchFiles, setBatchFiles] = useState<Record<string, BatchSummary>>({})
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
  }, [activeRef, setByPeer, setChatMessages])

  /** 消息移除后同步清理批次缓存与摘要计数 */
  const removeMessagesFromBatches = useCallback((removed: Set<string>) => {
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
  }, [])

  /** 打开/切换/关闭会话时清空当前批次预览缓存 */
  const clearBatchMessages = useCallback(() => {
    batchMessagesRef.current.clear()
    batchOrderCacheRef.current.clear()
    setBatchFiles({})
  }, [])

  /** 清空记录时一并重置批次缓存、重传标记与本地取消记录 */
  const clearAllBatches = useCallback(() => {
    batchMessagesRef.current.clear()
    batchOrderCacheRef.current.clear()
    retryingBatchesRef.current.clear()
    retryingAtRef.current.clear()
    dismissedBatchesRef.current.clear()
    saveDismissedBatches(dismissedBatchesRef.current)
    setBatchFiles({})
  }, [])

  /** 把历史分页携带的批次摘要并入本地缓存 */
  const mergePageBatches = useCallback((pageBatches: BatchSummary[]) => {
    if (pageBatches.length === 0) return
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
            performance.now() - (retryingAtRef.current.get(batch.batchId) ?? 0) < 5_000
          )
        ) {
          retryingBatchesRef.current.delete(batch.batchId)
          retryingAtRef.current.delete(batch.batchId)
        }
        if (!next[batch.batchId]) next = { ...next, [batch.batchId]: batch }
      }
      return next
    })
  }, [])

  return {
    batchFiles,
    batchFilesRef,
    batchMessagesRef,
    batchOrderCacheRef,
    dismissedBatchesRef,
    setBatchFiles,
    noteBatchMessages,
    refreshBatchSummaries,
    applyBatchSummary,
    handleBatchRemoved,
    handleBatchRetrying,
    removeMessagesFromBatches,
    clearBatchMessages,
    clearAllBatches,
    mergePageBatches,
  }
}
