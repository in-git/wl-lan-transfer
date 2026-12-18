import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { open } from '@tauri-apps/plugin-dialog'

import { t } from '../../i18n'
import { api, inspectFilesChunked } from '../../lib/api'
import { listenShared } from '../../lib/tauriEvents'
import { isShadowPeer, shadowMessage } from '../../lib/shadowPeers'
import type {
  BatchSendState,
  BatchSummary,
  ChatMessage,
  FileSendConfirm,
  Peer,
  TrustedPeer,
  UploadPrepareEvent,
  UploadQueueSnapshot,
} from '../../types'
import { BATCH_SEND_DIALOG_THRESHOLD } from './constants'

/** 发送入口的附加信息：viaDrop 只标记来源；relPaths 与 paths 对应，接收端据此镜像目录结构 */
interface SendFilesOptions {
  viaDrop?: boolean
  relPaths?: (string | null)[]
  /** 加入待发送区时已扫描过的文件信息，发送前直接复用，避免重复 inspect */
  knownFiles?: { path: string; size?: number }[]
  /** 拖入时预建的批量会话：复用它，避免弹窗延后或重复弹出 */
  existingSessionId?: string
}

interface SendingDeps {
  showToast: (text: string) => void
  peersRef: MutableRefObject<Peer[]>
  activeRef: MutableRefObject<string | null>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  upsertMessage: (message: ChatMessage) => void
  upsertSnapshot: (message: ChatMessage) => void
  upsertSnapshots: (messages: ChatMessage[]) => void
  /** bulk 批次摘要写入（applyBatchSummary） */
  applyBatchSummary: (summary: BatchSummary) => void
  appendShadowMessage: (message: ChatMessage) => void
  shadowName: (peerId: string) => string
  /** 立即从界面移除整批卡片，返回撤销函数：先处理 UI，再等待后端结果 */
  dismissBatch: (batchId: string, peerId: string) => () => void
  trustLevelOf: (peerId: string) => number
  setTrustedPeers: (peers: TrustedPeer[]) => void
  trustedRef: MutableRefObject<TrustedPeer[]>
}

/** 文本/文件发送、陌生设备确认弹窗与本地选文件 */
export function useSending({
  showToast,
  peersRef,
  activeRef,
  byPeerRef,
  upsertMessage,
  upsertSnapshot,
  upsertSnapshots,
  applyBatchSummary,
  appendShadowMessage,
  shadowName,
  dismissBatch,
  trustLevelOf,
  setTrustedPeers,
  trustedRef,
}: SendingDeps) {
  const [fileSendConfirm, setFileSendConfirm] = useState<FileSendConfirm | null>(null)
  /** 并发的多个批量发送会话：每批独立维护准备态、取消态与弹窗显隐 */
  const [batchSessions, setBatchSessions] = useState<BatchSendState[]>([])
  /** 与 batchSessions 同步的 ref：异步发送流程里读取当前会话，避免闭包拿到旧值 */
  const batchSessionsRef = useRef<BatchSendState[]>([])
  /** 分片拉取进度节流：每 5000 条刷新一次，避免几十万路径频繁重渲染 */
  const dropProgressRef = useRef(0)
  /** 准备进度 100ms 节流状态：扫描期间避免整棵 App 每秒数百次重渲染 */
  const progressThrottleRef = useRef<{
    dropAt: number
    dropTimer: number | null
    dropPending: { processed: number; total: number } | null
    prepareAt: number
    prepareTimer: number | null
    preparePending: { peerId: string; total: number; bytes: number; processed: number } | null
    sessionAt: number
    sessionTimer: number | null
    sessionPending: {
      sessionId: string
      total: number
      totalBytes: number
      prepared?: number
      preparedBytes?: number
    } | null
  }>({
    dropAt: 0,
    dropTimer: null,
    dropPending: null,
    prepareAt: 0,
    prepareTimer: null,
    preparePending: null,
    sessionAt: 0,
    sessionTimer: null,
    sessionPending: null,
  })
  /** 后端上传队列快照：按批聚合，用于展示排队位次与通道占用 */
  const [uploadQueue, setUploadQueue] = useState<UploadQueueSnapshot>({
    groups: [],
    smallSlots: 4,
    smallUsed: 0,
    largeSlots: 2,
    largeUsed: 0,
    queuedFiles: 0,
    runningFiles: 0,
  })
  /** 陌生设备发文件确认弹窗的回调 */
  const fileConfirmResolveRef = useRef<((approved: boolean) => void) | null>(null)
  /** 准备阶段用户点了取消：后端创建完消息后立即撤销，避免取消无效 */
  const batchAbortRef = useRef(new Set<string>())
  /** bulk 准备阶段会话 → 拖入 token：取消时调用 cancel_drop_batch 中止后端建批 */
  const preparingDropTokensRef = useRef(new Map<string, string>())
  /** 用户手动关闭了某批弹窗：传输继续，弹窗不再自动弹回 */
  const batchDismissedRef = useRef(new Set<string>())
  const sessionSeqRef = useRef(0)

  const nextSessionId = useCallback(
    () => `send-${Date.now().toString(36)}-${(sessionSeqRef.current += 1).toString(36)}`,
    [],
  )

  /** 拖入大批量文件时先建"准备中"会话，让模态框立即显示，不等待逐文件扫描 */
  const beginBatchSession = useCallback(
    (peerId: string, total: number) => {
      // 影分身文件直接落为本地消息，不走传输，无需批量进度会话
      if (isShadowPeer(peerId)) return null
      const sessionId = nextSessionId()
      const peer = peersRef.current.find((item) => item.id === peerId)
      const history = byPeerRef.current[peerId] ?? []
      batchAbortRef.current.delete(sessionId)
      batchDismissedRef.current.delete(sessionId)
      dropProgressRef.current = 0
      setBatchSessions((prev) => [
        ...prev,
        {
          sessionId,
          peerId,
          peerName:
            peer?.nickname ??
            history[history.length - 1]?.peerName ??
            t('status.unknownDevice'),
          batchId: null,
          preparing: true,
          total,
          totalBytes: 0,
        },
      ])
      return sessionId
    },
    [nextSessionId, peersRef, byPeerRef],
  )

  /** 预建会话的文件数/字节数在元信息扫描完成后修正（去重、失效都会改变实际数量） */
  const updateBatchSession = useCallback(
    (
      sessionId: string,
      total: number,
      totalBytes: number,
      prepared?: number,
      preparedBytes?: number,
    ) => {
      const throttle = progressThrottleRef.current
      throttle.sessionPending = {
        sessionId,
        total,
        totalBytes,
        prepared,
        preparedBytes,
      }
      const flush = () => {
        throttle.sessionTimer = null
        const value = throttle.sessionPending
        throttle.sessionPending = null
        if (!value) return
        throttle.sessionAt = performance.now()
        setBatchSessions((prev) =>
          prev.map((item) =>
            item.sessionId === value.sessionId && item.preparing
              ? {
                  ...item,
                  total: value.total,
                  totalBytes: value.totalBytes,
                  prepared: Math.max(item.prepared ?? 0, value.prepared ?? 0),
                  preparedBytes: Math.max(item.preparedBytes ?? 0, value.preparedBytes ?? 0),
                }
              : item,
          ),
        )
      }
      const immediate =
        (prepared !== undefined && total > 0 && prepared >= total) ||
        performance.now() - throttle.sessionAt >= 100
      if (immediate) {
        if (throttle.sessionTimer !== null) {
          window.clearTimeout(throttle.sessionTimer)
          throttle.sessionTimer = null
        }
        flush()
      } else if (throttle.sessionTimer === null) {
        throttle.sessionTimer = window.setTimeout(
          flush,
          Math.max(0, 100 - (performance.now() - throttle.sessionAt)),
        )
      }
    },
    [],
  )

  /** 展开结果分片拉取进度：阶段进度只增不减，100ms 节流，完成时立即刷新 */
  const handleDropProgress = useCallback((processed: number, total: number) => {
    if (processed < dropProgressRef.current + 5000 && processed < total) return
    dropProgressRef.current = processed
    const throttle = progressThrottleRef.current
    throttle.dropPending = { processed, total }
    const flush = () => {
      throttle.dropTimer = null
      const value = throttle.dropPending
      throttle.dropPending = null
      if (!value) return
      throttle.dropAt = performance.now()
      setBatchSessions((prev) =>
        prev.map((item) =>
          item.preparing
            ? {
                ...item,
                total:
                  value.total > 0 && value.total > (item.total ?? 0) ? value.total : item.total,
                prepared: Math.max(item.prepared ?? 0, value.processed),
              }
            : item,
        ),
      )
    }
    const immediate =
      (total > 0 && processed >= total) || performance.now() - throttle.dropAt >= 100
    if (immediate) {
      if (throttle.dropTimer !== null) {
        window.clearTimeout(throttle.dropTimer)
        throttle.dropTimer = null
      }
      flush()
    } else if (throttle.dropTimer === null) {
      throttle.dropTimer = window.setTimeout(
        flush,
        Math.max(0, 100 - (performance.now() - throttle.dropAt)),
      )
    }
  }, [])

  /** 后端 stat / 建消息阶段进度：事件不带本地会话号，只推进同设备最早的一个准备中会话 */
  const handleUploadPrepare = useCallback((event: UploadPrepareEvent) => {
    const throttle = progressThrottleRef.current
    throttle.preparePending = {
      peerId: event.peerId,
      total: event.total,
      bytes: event.bytes,
      processed: event.processed,
    }
    const flush = () => {
      throttle.prepareTimer = null
      const value = throttle.preparePending
      throttle.preparePending = null
      if (!value) return
      throttle.prepareAt = performance.now()
      setBatchSessions((prev) => {
        const index = prev.findIndex(
          (item) => item.preparing && item.peerId === value.peerId,
        )
        if (index < 0) return prev
        const item = prev[index]
        const next = [...prev]
        next[index] = {
          ...item,
          total: value.total > 0 ? value.total : item.total,
          totalBytes: value.bytes > 0 ? value.bytes : item.totalBytes,
          prepared: Math.max(item.prepared ?? 0, value.processed),
          preparedBytes: Math.max(item.preparedBytes ?? 0, value.bytes),
        }
        return next
      })
    }
    // 只有单个事件字段的时间戳用本次周期起点判断
    const immediate =
      (event.total > 0 && event.processed >= event.total) ||
      performance.now() - throttle.prepareAt >= 100
    if (immediate) {
      if (throttle.prepareTimer !== null) {
        window.clearTimeout(throttle.prepareTimer)
        throttle.prepareTimer = null
      }
      flush()
    } else if (throttle.prepareTimer === null) {
      throttle.prepareTimer = window.setTimeout(
        flush,
        Math.max(0, 100 - (performance.now() - throttle.prepareAt)),
      )
    }
  }, [])

  /** 拖入后未真正发送（全部去重/失效，或切换会话）：收掉预建会话 */
  const dropBatchSession = useCallback((sessionId: string) => {
    batchAbortRef.current.delete(sessionId)
    batchDismissedRef.current.delete(sessionId)
    setBatchSessions((prev) => prev.filter((item) => item.sessionId !== sessionId))
  }, [])

  useEffect(() => {
    batchSessionsRef.current = batchSessions
  }, [batchSessions])

  useEffect(() => {
    let alive = true
    void api.getUploadQueue().then((snapshot) => {
      if (alive) setUploadQueue(snapshot)
    }).catch(() => {})
    let stop: (() => void) | undefined
    void listenShared<UploadQueueSnapshot>('upload-queue', ({ payload }) => {
      if (alive) setUploadQueue(payload)
    }).then((unlisten) => {
      stop = unlisten
    })
    return () => {
      alive = false
      stop?.()
    }
  }, [])

  const requestFileSendConfirm = useCallback(
    (peerId: string, peerName: string, paths: string[]) =>
      new Promise<boolean>((resolve) => {
        fileConfirmResolveRef.current?.(false)
        fileConfirmResolveRef.current = resolve
        setFileSendConfirm({ peerId, peerName, paths })
      }),
    [],
  )

  const resolveFileSendConfirm = useCallback(
    async (approved: boolean, trust: boolean) => {
      const pending = fileSendConfirm
      const resolve = fileConfirmResolveRef.current
      fileConfirmResolveRef.current = null
      setFileSendConfirm(null)
      if (approved && trust && pending) {
        try {
          const list = await api.setTrustLevel(pending.peerId, pending.peerName, 1)
          trustedRef.current = list
          setTrustedPeers(list)
        } catch (err) {
          showToast(String(err))
        }
      }
      resolve?.(approved)
    },
    [fileSendConfirm, showToast, setTrustedPeers, trustedRef],
  )

  const sendFilesTo = useCallback(
    async (peerId: string, paths: string[], options?: SendFilesOptions) => {
      if (paths.length === 0) return false
      if (isShadowPeer(peerId)) {
        if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
        const name = shadowName(peerId)
        const metas = await api.inspectFiles(paths)
        const valid = metas.filter((item) => item.exists)
        if (valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) return false
        for (const item of valid) {
          appendShadowMessage(
            shadowMessage(peerId, name, {
              kind: 'file',
              fileName: item.name,
              fileSize: item.size,
              filePath: item.path,
            }),
          )
        }
        return true
      }
      if (trustLevelOf(peerId) === 0) {
        const peer = peersRef.current.find((item) => item.id === peerId)
        const history = byPeerRef.current[peerId] ?? []
        const peerName =
          peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
        const approved = await requestFileSendConfirm(peerId, peerName, paths)
        if (!approved) {
          if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
          return false
        }
      }
      try {
        // 调用方未传会话时，复用同设备仍在准备中的会话，避免删旧建新导致弹窗闪一次
        const existingSessionId =
          options?.existingSessionId ??
          batchSessionsRef.current.find(
            (item) =>
              item.peerId === peerId &&
              item.preparing &&
              !batchDismissedRef.current.has(item.sessionId) &&
              !batchAbortRef.current.has(item.sessionId),
          )?.sessionId
        // 待发送区已扫描过元信息：直接复用，发送前不再全量 inspect；size 为空表示加入时文件已失效
        const known = options?.knownFiles
        const reuseKnown = Boolean(known && known.length > 0)
        let validMetas: { path: string; size: number }[]
        if (reuseKnown) {
          const sizeByPath = new Map(
            (known ?? [])
              .filter((file) => file.size !== undefined)
              .map((file) => [file.path, file.size as number]),
          )
          validMetas = paths
            .filter((path) => sizeByPath.has(path))
            .map((path) => ({ path, size: sizeByPath.get(path) as number }))
        } else {
          // 直接发送路径同样分片 inspect，避免几十万路径一次 IPC 阻塞界面
          const metas = await inspectFilesChunked(paths, undefined, (processed, bytes, total) => {
            if (existingSessionId) {
              updateBatchSession(existingSessionId, total, bytes, processed, bytes)
            }
          })
          validMetas = metas
            .filter((item) => item.exists)
            .map((item) => ({ path: item.path, size: item.size }))
        }
        const valid = validMetas.map((item) => item.path)
        // 复用待发送区结果时，已被删除的文件由后端过滤，等发送后再统一提示
        if (!reuseKnown && valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) {
          if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
          if (reuseKnown) showToast(t('status.fileInvalid'))
          return false
        }
        // 有效路径对应的相对路径（拖入文件夹时保留目录结构）
        const relByPath = new Map(
          paths.map((path, index) => [path, options?.relPaths?.[index] ?? null]),
        )
        const relPaths = valid.map((path) => relByPath.get(path) ?? null)
        // 批量上传：拖入超过 50 时会话已在拖入瞬间预建，这里直接复用；否则此时才建
        const batch = valid.length > BATCH_SEND_DIALOG_THRESHOLD
        if (existingSessionId && batchAbortRef.current.has(existingSessionId)) {
          // 准备阶段用户已点取消
          dropBatchSession(existingSessionId)
          return false
        }
        if (existingSessionId && !batch) {
          // 预建后去重/失效导致数量掉到批量阈值以下
          dropBatchSession(existingSessionId)
        }
        const sessionId = batch ? existingSessionId ?? nextSessionId() : null
        if (batch && sessionId && !existingSessionId) {
          const peer = peersRef.current.find((item) => item.id === peerId)
          const history = byPeerRef.current[peerId] ?? []
          batchAbortRef.current.delete(sessionId)
          batchDismissedRef.current.delete(sessionId)
          setBatchSessions((prev) => [
            ...prev,
            {
              sessionId,
              peerId,
              peerName:
                peer?.nickname ??
                history[history.length - 1]?.peerName ??
                t('status.unknownDevice'),
              batchId: null,
              preparing: true,
              total: valid.length,
              totalBytes: validMetas.reduce((sum, item) => sum + item.size, 0),
            },
          ])
        }
        const result = await api.sendFiles(peerId, valid, relPaths)
        // 加入待发送区后文件被删除：后端已过滤掉失效文件，数量不一致时提示
        if (reuseKnown && result.total < paths.length) showToast(t('status.fileInvalid'))
        // 准备阶段点了取消：消息已创建，直接撤销本批次，不再进入传输
        if (batch && sessionId && batchAbortRef.current.has(sessionId)) {
          batchAbortRef.current.delete(sessionId)
          setBatchSessions((prev) => prev.filter((item) => item.sessionId !== sessionId))
          // 有批次号时走整批取消：接收端同步移除该批次的接收卡片；
          // 单个批量 invoke 替代逐条 cancel_receive（上万文件时是上万次 IPC）
          if (result.batchId) {
            // 事件可能已经把卡片带进聊天：等后端确认取消成功后再移除，失败则保留卡片
            try {
              await api.cancelSendBatch(result.batchId, peerId)
              dismissBatch(result.batchId, peerId)
            } catch {
              // 后端取消失败：保留卡片，让用户重试
            }
          } else {
            await api
              .cancelSends(
                result.preview.map((message) => message.id),
                peerId,
              )
              .catch(() => {})
          }
          return false
        }
        // 返回的是创建时快照（状态固定为 sending）；小文件可能在 invoke 返回前就已传完，
        // 用快照合并时不能把本地 done/failed 覆盖回 sending。
        upsertSnapshots(result.preview)
        // 每批独立更新：另一个批次正在展示时不会被覆盖
        if (batch && sessionId) {
          if (result.total === 0 || result.preview.length === 0) {
            setBatchSessions((prev) => prev.filter((item) => item.sessionId !== sessionId))
          } else {
            setBatchSessions((prev) =>
              prev.map((item) =>
                item.sessionId === sessionId
                  ? {
                      ...item,
                      batchId: result.batchId,
                      preparing: false,
                      total: result.total,
                      totalBytes: result.totalBytes,
                      prepared: result.total,
                      preparedBytes: result.totalBytes,
                    }
                  : item,
              ),
            )
          }
        }
        // 对方离线时后端直接排队（状态 pending），上线后自动上传
        if (result.total > 0 && result.queued) {
          showToast(t('status.peerOfflineQueued'))
        }
        return result.total > 0
      } catch (err) {
        // 准备阶段就失败时把对应会话收掉，别停在 0% 上
        setBatchSessions((prev) => prev.filter((item) => !item.preparing))
        showToast(String(err))
        return false
      }
    },
    [
      requestFileSendConfirm,
      showToast,
      trustLevelOf,
      upsertSnapshot,
      upsertSnapshots,
      shadowName,
      appendShadowMessage,
      peersRef,
      byPeerRef,
      nextSessionId,
      dropBatchSession,
    ],
  )

  /**
   * bulk 大批次直发：路径留在后端直接建批，前端只拿摘要与前 40 条预览。
   * 陌生设备确认弹窗只读取前 5 个文件名；准备阶段取消走 cancel_drop_batch。
   */
  const sendDropBatch = useCallback(
    async (peerId: string, token: string, count: number, existingSessionId?: string) => {
      if (isShadowPeer(peerId)) {
        void api.discardDropBatch(token).catch(() => {})
        return false
      }
      // 复用拖入瞬间预建的会话；没有则补建一个准备态会话
      let sessionId = existingSessionId
      if (!sessionId) {
        sessionId =
          batchSessionsRef.current.find(
            (item) =>
              item.peerId === peerId &&
              item.preparing &&
              !batchDismissedRef.current.has(item.sessionId) &&
              !batchAbortRef.current.has(item.sessionId),
          )?.sessionId ?? nextSessionId()
      }
      const sessionExists = batchSessionsRef.current.some((item) => item.sessionId === sessionId)
      if (!sessionExists) {
        const peer = peersRef.current.find((item) => item.id === peerId)
        const history = byPeerRef.current[peerId] ?? []
        batchAbortRef.current.delete(sessionId)
        batchDismissedRef.current.delete(sessionId)
        setBatchSessions((prev) =>
          prev.some((item) => item.sessionId === sessionId)
            ? prev
            : [
                ...prev,
                {
                  sessionId,
                  peerId,
                  peerName:
                    peer?.nickname ??
                    history[history.length - 1]?.peerName ??
                    t('status.unknownDevice'),
                  batchId: null,
                  preparing: true,
                  total: count,
                  totalBytes: 0,
                },
              ],
        )
      } else {
        updateBatchSession(sessionId, count, 0)
      }
      if (trustLevelOf(peerId) === 0) {
        let peekPaths: string[] = []
        try {
          peekPaths = await api.peekDropBatch(token, 5)
        } catch {
          peekPaths = []
        }
        const peer = peersRef.current.find((item) => item.id === peerId)
        const history = byPeerRef.current[peerId] ?? []
        const peerName =
          peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
        const approved = await requestFileSendConfirm(peerId, peerName, peekPaths)
        if (!approved) {
          dropBatchSession(sessionId)
          void api.discardDropBatch(token).catch(() => {})
          return false
        }
      }
      if (batchAbortRef.current.has(sessionId)) {
        dropBatchSession(sessionId)
        void api.cancelDropBatch(token).catch(() => {})
        return false
      }
      preparingDropTokensRef.current.set(sessionId, token)
      try {
        const result = await api.sendDropBatch(peerId, token)
        preparingDropTokensRef.current.delete(sessionId)
        if (result.invalidCount > 0) showToast(t('status.fileInvalid'))
        if (result.summary) {
          applyBatchSummary(result.summary)
        } else if (result.preview.length > 0) {
          upsertSnapshots(result.preview)
        }
        if (result.total === 0) {
          dropBatchSession(sessionId)
          return false
        }
        // 有效文件不足批量阈值时后端不建批：消息已按普通文件写入，收掉准备会话即可
        if (!result.batchId) {
          dropBatchSession(sessionId)
          return true
        }
        setBatchSessions((prev) =>
          prev.map((item) =>
            item.sessionId === sessionId
              ? {
                  ...item,
                  batchId: result.batchId,
                  preparing: false,
                  total: result.total,
                  totalBytes: result.totalBytes,
                  prepared: result.total,
                  preparedBytes: result.totalBytes,
                }
              : item,
          ),
        )
        if (result.queued) showToast(t('status.peerOfflineQueued'))
        return true
      } catch (err) {
        preparingDropTokensRef.current.delete(sessionId)
        dropBatchSession(sessionId)
        const message = String(err)
        // 用户准备阶段主动取消：不弹错误提示
        if (!message.includes('__drop_cancelled__')) showToast(message)
        return false
      }
    },
    [
      applyBatchSummary,
      byPeerRef,
      dropBatchSession,
      nextSessionId,
      peersRef,
      requestFileSendConfirm,
      showToast,
      trustLevelOf,
      updateBatchSession,
      upsertSnapshots,
    ],
  )

  /** 收起某一批的弹窗：只影响显示，传输继续 */
  const closeBatchSend = useCallback((sessionId?: string) => {
    setBatchSessions((prev) => {
      const target = sessionId ?? prev.find((item) => !item.dismissed)?.sessionId
      if (!target) return prev
      batchDismissedRef.current.add(target)
      return prev.map((item) =>
        item.sessionId === target ? { ...item, dismissed: true } : item,
      )
    })
  }, [])

  /** 发送方点击聊天里的批次卡片：按批次号重新打开对应批次的进度 */
  const openBatchProgress = useCallback(
    (peerId: string, batchId: string, total: number) => {
      const history = byPeerRef.current[peerId] ?? []
      const peer = peersRef.current.find((item) => item.id === peerId)
      const peerName =
        peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
      const sessionId = nextSessionId()
      batchDismissedRef.current.delete(sessionId)
      setBatchSessions((prev) => {
        const existing = prev.find((item) => item.batchId === batchId)
        if (existing) {
          return prev.map((item) =>
            item.sessionId === existing.sessionId ? { ...item, dismissed: false } : item,
          )
        }
        return [
          ...prev,
          { sessionId, peerId, peerName, batchId, total, dismissed: false },
        ]
      })
    },
    [byPeerRef, peersRef, nextSessionId],
  )

  /** 取消指定批次：排队项由后端队列立即摘除，在途项中断后释放槽位 */
  const cancelBatchSend = useCallback(
    async (sessionId?: string) => {
      const current = batchSessions.find(
        (item) => item.sessionId === sessionId || (!sessionId && !item.dismissed),
      )
      if (!current) return
      if (current.preparing && current.sessionId) {
        batchAbortRef.current.add(current.sessionId)
        // bulk 准备阶段：通知后端中止 stat / 建批循环
        const dropToken = preparingDropTokensRef.current.get(current.sessionId)
        if (dropToken) {
          preparingDropTokensRef.current.delete(current.sessionId)
          void api.cancelDropBatch(dropToken).catch(() => {})
        }
      }
      if (current.batchId) {
        // 等后端确认取消成功后再移除会话与卡片；失败则保留现场
        try {
          await api.cancelSendBatch(current.batchId, current.peerId)
          setBatchSessions((prev) => prev.filter((item) => item.sessionId !== current.sessionId))
          dismissBatch(current.batchId, current.peerId)
        } catch {
          // 后端取消失败：传输弹窗与卡片都保留
        }
      } else {
        setBatchSessions((prev) => prev.filter((item) => item.sessionId !== current.sessionId))
      }
    },
    [batchSessions, dismissBatch],
  )

  const sendText = useCallback(
    async (text: string, rich = false) => {
      const peerId = activeRef.current
      if (!peerId) return
      if (isShadowPeer(peerId)) {
        appendShadowMessage(
          shadowMessage(peerId, shadowName(peerId), { kind: 'text', text, rich }),
        )
        return
      }
      try {
        const message = await api.sendText(peerId, text, rich)
        upsertMessage(message)
        if (message.status === 'pending') showToast(t('status.peerOfflineQueued'))
        else if (message.kind === 'file') showToast(t('status.longTextSentAsFile'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage, appendShadowMessage, shadowName, activeRef],
  )

  const sendMessagesTo = useCallback(
    async (peerId: string, messages: ChatMessage[]) => {
      if (!messages.length) return
      if (isShadowPeer(peerId)) {
        const name = shadowName(peerId)
        for (const message of messages) {
          if (message.kind === 'text') {
            appendShadowMessage(
              shadowMessage(peerId, name, {
                kind: 'text',
                text: message.text ?? '',
                rich: message.rich,
              }),
            )
          }
        }
        const paths = messages
          .filter((message) => message.kind !== 'text' && message.filePath)
          .map((message) => message.filePath as string)
        if (paths.length) await sendFilesTo(peerId, paths)
        return
      }
      try {
        let didSend = false
        // 按原始顺序发送：文本逐条落库，连续文件聚成一批（保留宫格与批次语义）。
        // 每段都 await 完成后再处理下一段，保证后段 seq 一定大于前段，顺序与选中顺序一致。
        let pendingPaths: string[] = []
        const flushFiles = async () => {
          if (pendingPaths.length && (await sendFilesTo(peerId, pendingPaths))) didSend = true
          pendingPaths = []
        }
        for (const message of messages) {
          if (message.kind === 'text') {
            await flushFiles()
            const sent = await api.sendText(peerId, message.text ?? '', Boolean(message.rich))
            upsertMessage(sent)
            didSend = true
          } else if (message.filePath) {
            pendingPaths.push(message.filePath)
          }
        }
        await flushFiles()
        if (didSend) showToast(t('status.sent'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [sendFilesTo, showToast, upsertMessage, appendShadowMessage, shadowName],
  )

  const retrySend = useCallback(
    async (id: string) => {
      try {
        upsertMessage(await api.retrySend(id))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage],
  )

  const retryReceive = useCallback(
    async (id: string) => {
      try {
        upsertMessage(await api.retryReceive(id))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage],
  )

  const pickFiles = useCallback(async () => {
    const peerId = activeRef.current
    if (!peerId) return
    try {
      const selected = await open({
        multiple: true,
        title: t('status.pickFilesTitle'),
      })
      if (!selected) return
      const paths = Array.isArray(selected) ? selected : [selected]
      if (paths.length > 0) await sendFilesTo(peerId, paths)
    } catch (err) {
      showToast(String(err))
    }
  }, [activeRef, sendFilesTo, showToast])

  return {
    fileSendConfirm,
    resolveFileSendConfirm,
    batchSessions,
    uploadQueue,
    beginBatchSession,
    updateBatchSession,
    handleDropProgress,
    handleUploadPrepare,
    dropBatchSession,
    cancelBatchSend,
    closeBatchSend,
    openBatchProgress,
    sendFilesTo,
    sendDropBatch,
    sendText,
    sendMessagesTo,
    retrySend,
    retryReceive,
    pickFiles,
  }
}
