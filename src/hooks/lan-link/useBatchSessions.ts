import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { isShadowPeer } from '../../lib/shadowPeers'
import { listenShared } from '../../lib/tauriEvents'
import type {
  BatchSendState,
  ChatMessage,
  Peer,
  UploadPrepareEvent,
  UploadQueueSnapshot,
} from '../../types'

interface BatchSessionsDeps {
  peersRef: MutableRefObject<Peer[]>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  trustLevelOf: (peerId: string) => number
  /** 立即从界面移除整批卡片，返回撤销函数：先处理 UI，再等待后端结果 */
  dismissBatch: (batchId: string, peerId: string) => () => void
}

/** 批量上传会话、上传队列快照与准备阶段进度 */
export function useBatchSessions({
  peersRef,
  byPeerRef,
  trustLevelOf,
  dismissBatch,
}: BatchSessionsDeps) {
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
      // 陌生设备必须先经过确认发送，确认前不预建批量上传模态框
      if (trustLevelOf(peerId) === 0) return null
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
    [nextSessionId, peersRef, byPeerRef, trustLevelOf],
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

  return {
    batchSessions,
    setBatchSessions,
    batchSessionsRef,
    uploadQueue,
    batchAbortRef,
    preparingDropTokensRef,
    batchDismissedRef,
    nextSessionId,
    beginBatchSession,
    updateBatchSession,
    dropBatchSession,
    handleDropProgress,
    handleUploadPrepare,
    closeBatchSend,
    openBatchProgress,
    cancelBatchSend,
  }
}
