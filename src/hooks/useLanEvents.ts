import { useEffect, useRef, useState } from 'react'
import { listenShared as listen } from '../lib/tauriEvents'
import type {
  BatchRetryingEvent,
  BatchSummary,
  ChatMessage,
  MessagesClearedEvent,
  Peer,
  PeerCancelReceiveEvent,
  PeerRecallEvent,
  RemoteAccessIncomingRequest,
  RemoteAccessRequestCancelledEvent,
  RemoteAccessStateEvent,
  RemoteDownloadEvent,
  RemoteSharedAccessState,
  SharedActivityEntry,
  SharedDownloadEvent,
  TransferEvent,
  TrustIncomingRequest,
  TrustRevokedEvent,
  TrustResultEvent,
  UploadPrepareEvent,
} from '../types'
import { api, collectDropBatch } from '../lib/api'
import { playIncomingSound } from '../lib/sound'
import { BULK_BATCH_THRESHOLD } from './lan-link/constants'

/** 同一批次提醒记录的保留时间 */
const BATCH_NOTICE_TTL = 600_000
/** 未携带批次 ID 时，同设备多文件只提醒一次的时间窗口 */
const PEER_NOTICE_WINDOW = 1_500
/** 文件消息合并下发窗口：批量传输时聚合成一次状态更新 */
const FILE_MESSAGE_BATCH_DELAY = 80
/** chat-messages 分片合并窗口：后端按 200 条分片下发，合并后再触发状态更新 */
const BATCH_MESSAGE_FLUSH_DELAY = 80
/** 合并缓冲达到该数量立即下发，避免长时间不刷新；批量暂停 / 继续一次会重发整批状态 */
const BATCH_MESSAGE_FLUSH_LIMIT = 10_000

interface LanEventsOptions {
  onPeers: (peers: Peer[]) => void
  onMessage: (message: ChatMessage) => void
  /** 批量创建的文件消息，一次合并避免逐条 setState */
  onMessages: (messages: ChatMessage[]) => void
  onRemoved: (id: string) => void
  onRemovedMany: (ids: string[]) => void
  onBatchRemoved: (batchId: string) => void
  /** 批次自动重传状态变化：两端卡片据此保持传输态 */
  onBatchRetrying: (event: BatchRetryingEvent) => void
  /** 后端批次摘要事件：bulk 批次进度与状态以此为准 */
  onBatchSummary?: (summary: BatchSummary) => void
  onCleared: (event: MessagesClearedEvent) => void
  onTransfer: (event: TransferEvent) => void
  /** 批量进度事件：后端按批下发，避免上万文件逐条事件 */
  onTransfers: (events: TransferEvent[]) => void
  onNotice: (text: string) => void
  /** 对端撤回消息 */
  onPeerRecall: (event: PeerRecallEvent) => void
  /** 对端取消接收文件 */
  onPeerCancelReceive: (event: PeerCancelReceiveEvent) => void
  onTrustRequest: (request: TrustIncomingRequest) => void
  onTrustResult: (result: TrustResultEvent) => void
  onTrustCancel: (requestId: string) => void
  onTrustRevoked: (event: TrustRevokedEvent) => void
  onAccessRequest: (request: RemoteAccessIncomingRequest) => void
  onAccessRequestCancelled: (event: RemoteAccessRequestCancelledEvent) => void
  onAccessState: (state: RemoteAccessStateEvent) => void
  onAccessShared: (state: RemoteSharedAccessState) => void
  onRemoteDownload: (event: RemoteDownloadEvent) => void
  onSharedDownload: (event: SharedDownloadEvent) => void
  onSharedActivity: (entry: SharedActivityEntry) => void
  onDrop: (
    paths: string[],
    screenX: number,
    screenY: number,
    relPaths?: string[],
    count?: number,
  ) => void
  /** 拖入瞬间上报顶层项数与是否含文件夹，用于在后端展开海量文件期间提前弹出进度模态框 */
  onDropStarted?: (count: number, hasDir: boolean, screenX: number, screenY: number) => void
  /** 超大拖入（bulk）：路径留在后端，前端只拿 token 与数量直接走建批通道 */
  onBulkDrop?: (token: string, count: number, screenX: number, screenY: number) => void
  /** 后端批量发送准备进度 */
  onUploadPrepare?: (event: UploadPrepareEvent) => void
  /** 展开结果分片拉取进度 */
  onDropProgress?: (processed: number, total: number) => void
  /** 外部文件拖拽移动时上报屏幕坐标（来自主窗口自定义 drop target） */
  onDragOver?: (screenX: number, screenY: number) => void
  /** 原生拖拽结束（放下或取消） */
  onNativeDragEnd?: () => void
  /** 事件监听器注册成功后回调一次：主动拉取设备快照，补上启动竞态窗口内丢失的事件 */
  onEventsReady?: () => void
}

/** 订阅后端事件；主窗口自定义 drop target 负责解析外部文件并上报路径 */
export function useLanEvents({
  onPeers,
  onMessage,
  onMessages,
  onRemoved,
  onRemovedMany,
  onBatchRemoved,
  onBatchRetrying,
  onBatchSummary,
  onCleared,
  onTransfer,
  onTransfers,
  onNotice,
  onPeerRecall,
  onPeerCancelReceive,
  onTrustRequest,
  onTrustResult,
  onTrustCancel,
  onTrustRevoked,
  onAccessRequest,
  onAccessRequestCancelled,
  onAccessState,
  onAccessShared,
  onRemoteDownload,
  onSharedDownload,
  onSharedActivity,
  onDrop,
  onDropStarted,
  onBulkDrop,
  onUploadPrepare,
  onDropProgress,
  onDragOver,
  onNativeDragEnd,
  onEventsReady,
}: LanEventsOptions): { dragging: boolean; draggingImages: boolean } {
  const [dragging, setDragging] = useState(false)
  const [draggingImages, setDraggingImages] = useState(false)
  const lastDragOverLogAt = useRef(0)
  /** 回调统一走 ref，订阅只建立一次，避免上层重渲染导致反复 unlisten/listen */
  const handlers = useRef({
    onPeers,
    onMessage,
    onMessages,
    onRemoved,
    onRemovedMany,
    onBatchRemoved,
    onBatchRetrying,
    onBatchSummary,
    onCleared,
    onTransfer,
    onTransfers,
    onNotice,
    onPeerRecall,
    onPeerCancelReceive,
    onTrustRequest,
    onTrustResult,
    onTrustCancel,
    onTrustRevoked,
    onAccessRequest,
    onAccessRequestCancelled,
    onAccessState,
    onAccessShared,
    onRemoteDownload,
    onSharedDownload,
    onSharedActivity,
    onDrop,
    onDropStarted,
    onBulkDrop,
    onUploadPrepare,
    onDropProgress,
    onDragOver,
    onNativeDragEnd,
    onEventsReady,
  })
  handlers.current = {
    onPeers,
    onMessage,
    onMessages,
    onRemoved,
    onRemovedMany,
    onBatchRemoved,
    onBatchRetrying,
    onBatchSummary,
    onCleared,
    onTransfer,
    onTransfers,
    onNotice,
    onPeerRecall,
    onPeerCancelReceive,
    onTrustRequest,
    onTrustResult,
    onTrustCancel,
    onTrustRevoked,
    onAccessRequest,
    onAccessRequestCancelled,
    onAccessState,
    onAccessShared,
    onRemoteDownload,
    onSharedDownload,
    onSharedActivity,
    onDrop,
    onDropStarted,
    onBulkDrop,
    onUploadPrepare,
    onDropProgress,
    onDragOver,
    onNativeDragEnd,
    onEventsReady,
  }
  /** 已提醒过的文件批次，同一批多文件只响一次 */
  const playedBatches = useRef(new Map<string, number>())
  /** 无批次 ID 时的同设备提醒节流时间 */
  const lastSoundAt = useRef(new Map<string, number>())
  /** 文件消息合并缓冲，避免上万文件逐条触发 setState */
  const pendingFileMessages = useRef(new Map<string, ChatMessage>())
  const fileFlushTimer = useRef<number | null>(null)
  /** chat-messages 分片合并缓冲，避免大批量发送时每个分片都触发一次 setState */
  const pendingBatchMessages = useRef(new Map<string, ChatMessage>())
  const batchFlushTimer = useRef<number | null>(null)

  useEffect(() => {
    let disposed = false
    const disposers: Array<() => void> = []

    const flushFileMessages = () => {
      fileFlushTimer.current = null
      const pending = pendingFileMessages.current
      if (pending.size === 0) return
      pendingFileMessages.current = new Map()
      handlers.current.onMessages(Array.from(pending.values()))
    }

    const flushBatchMessages = () => {
      batchFlushTimer.current = null
      const pending = pendingBatchMessages.current
      if (pending.size === 0) return
      pendingBatchMessages.current = new Map()
      handlers.current.onMessages(Array.from(pending.values()))
    }

    const handleLanEvent = (name: string, value: unknown) => {
      switch (name) {
        case 'peers-updated':
          handlers.current.onPeers(value as Peer[])
          break
        case 'chat-message': {
          const payload = value as ChatMessage
          if (payload.direction === 'in') {
            const now = Date.now()
            if (payload.kind === 'file') {
              const batchId = payload.batchId ?? ''
              if (batchId) {
                const played = playedBatches.current
                if (!played.has(batchId)) {
                  played.set(batchId, now)
                  playIncomingSound()
                  for (const [key, at] of played) {
                    if (now - at > BATCH_NOTICE_TTL) played.delete(key)
                  }
                }
              } else {
                // 旧版本或安卓端未携带批次 ID：同设备短时间内只提醒一次
                const last = lastSoundAt.current.get(payload.peerId) ?? 0
                if (now - last > PEER_NOTICE_WINDOW) {
                  lastSoundAt.current.set(payload.peerId, now)
                  playIncomingSound()
                }
              }
            } else {
              playIncomingSound()
            }
          }
          // 文件消息合并成批下发，文本消息即时下发
          if (payload.kind === 'file') {
            pendingFileMessages.current.set(payload.id, payload)
            if (fileFlushTimer.current === null) {
              fileFlushTimer.current = window.setTimeout(
                flushFileMessages,
                FILE_MESSAGE_BATCH_DELAY,
              )
            }
          } else {
            handlers.current.onMessage(payload)
          }
          break
        }
        case 'chat-messages': {
          const payload = value as ChatMessage[]
          if (!payload?.length) break
          // 分片先入缓冲，短窗口内合并后一次下发
          for (const message of payload) pendingBatchMessages.current.set(message.id, message)
          if (pendingBatchMessages.current.size >= BATCH_MESSAGE_FLUSH_LIMIT) {
            if (batchFlushTimer.current !== null) {
              window.clearTimeout(batchFlushTimer.current)
              batchFlushTimer.current = null
            }
            flushBatchMessages()
            break
          }
          if (batchFlushTimer.current === null) {
            batchFlushTimer.current = window.setTimeout(
              flushBatchMessages,
              BATCH_MESSAGE_FLUSH_DELAY,
            )
          }
          break
        }
        case 'message-removed':
          handlers.current.onRemoved(value as string)
          break
        case 'messages-removed':
          handlers.current.onRemovedMany(value as string[])
          break
        case 'batch-removed':
          handlers.current.onBatchRemoved(value as string)
          break
        case 'batch-retrying':
          handlers.current.onBatchRetrying(value as BatchRetryingEvent)
          break
        case 'batch-summary':
          handlers.current.onBatchSummary?.(value as BatchSummary)
          break
        case 'messages-cleared':
          handlers.current.onCleared(value as MessagesClearedEvent)
          break
        case 'transfer':
          handlers.current.onTransfer(value as TransferEvent)
          break
        case 'transfers': {
          const payload = value as TransferEvent[]
          if (payload?.length) handlers.current.onTransfers(payload)
          break
        }
        case 'upload-prepare':
          handlers.current.onUploadPrepare?.(value as UploadPrepareEvent)
          break
        case 'notice':
          handlers.current.onNotice(value as string)
          break
        case 'peer-recall':
          handlers.current.onPeerRecall(value as PeerRecallEvent)
          break
        case 'peer-cancel-receive':
          handlers.current.onPeerCancelReceive(value as PeerCancelReceiveEvent)
          break
        case 'trust-request':
          handlers.current.onTrustRequest(value as TrustIncomingRequest)
          break
        case 'trust-result':
          handlers.current.onTrustResult(value as TrustResultEvent)
          break
        case 'trust-cancel':
          handlers.current.onTrustCancel(value as string)
          break
        case 'trust-revoked':
          handlers.current.onTrustRevoked(value as TrustRevokedEvent)
          break
        case 'access-request':
          handlers.current.onAccessRequest(value as RemoteAccessIncomingRequest)
          break
        case 'access-request-cancelled':
          handlers.current.onAccessRequestCancelled(
            value as RemoteAccessRequestCancelledEvent,
          )
          break
        case 'access-state':
          handlers.current.onAccessState(value as RemoteAccessStateEvent)
          break
        case 'access-shared':
          handlers.current.onAccessShared(value as RemoteSharedAccessState)
          break
        case 'remote-download':
          handlers.current.onRemoteDownload(value as RemoteDownloadEvent)
          break
        case 'shared-download':
          handlers.current.onSharedDownload(value as SharedDownloadEvent)
          break
        case 'shared-activity':
          handlers.current.onSharedActivity(value as SharedActivityEntry)
          break
        case 'external-drag': {
          const payload =
            typeof value === 'string'
              ? { state: value, hasImage: false }
              : ((value as { state?: string; hasImage?: boolean } | null) ?? {})
          const enter = payload.state === 'enter'
          api.dragDebugLog(
            `external-drag state=${payload.state ?? ''} hasImage=${Boolean(payload.hasImage)} -> dragging=${enter} draggingImages=${enter && Boolean(payload.hasImage)}`,
          )
          setDragging(enter)
          setDraggingImages(enter && Boolean(payload.hasImage))
          break
        }
        case 'external-drag-over': {
          const payload = value as { x?: number; y?: number } | null
          const now = Date.now()
          if (now - lastDragOverLogAt.current >= 500) {
            lastDragOverLogAt.current = now
            api.dragDebugLog(`external-drag-over x=${payload?.x ?? 0} y=${payload?.y ?? 0}`)
          }
          setDragging(true)
          handlers.current.onDragOver?.(payload?.x ?? 0, payload?.y ?? 0)
          break
        }
        case 'external-drop-started': {
          const payload = value as { count?: number; hasDir?: boolean; x?: number; y?: number } | null
          api.dragDebugLog(
            `external-drop-started count=${payload?.count ?? 0} hasDir=${Boolean(payload?.hasDir)} x=${payload?.x ?? 0} y=${payload?.y ?? 0}`,
          )
          // 此时后端仍在展开海量文件，不清除 dragging，保持拖拽反馈
          handlers.current.onDropStarted?.(
            payload?.count ?? 0,
            payload?.hasDir ?? false,
            payload?.x ?? 0,
            payload?.y ?? 0,
          )
          break;
        }
        case 'external-drop': {
          const payload = value as {
            token?: string
            paths?: string[]
            relPaths?: string[]
            count?: number
            x?: number
            y?: number
          } | null
          api.dragDebugLog(
            `external-drop token=${payload?.token ? 'yes' : 'no'} count=${payload?.count ?? 0} paths=${payload?.paths?.length ?? 0} x=${payload?.x ?? 0} y=${payload?.y ?? 0}`,
          )
          setDragging(false)
          setDraggingImages(false)
          const x = payload?.x ?? 0
          const y = payload?.y ?? 0
          const expandedCount = payload?.count ?? 0
          if (payload?.token) {
            // 超过 bulk 阈值：路径留在后端直接建批，不再分片拉取到 WebView
            if (expandedCount > BULK_BATCH_THRESHOLD && handlers.current.onBulkDrop) {
              handlers.current.onBulkDrop(payload.token, expandedCount, x, y)
              break
            }
            // 后端只发 token，真实路径分片拉取；拉取期间界面已恢复响应和绘制
            void collectDropBatch(payload.token, (processed, total) => {
              handlers.current.onDropProgress?.(processed, total || expandedCount)
            })
              .then(({ paths, relPaths }) => {
                if (paths.length > 0) {
                  handlers.current.onDrop(paths, x, y, relPaths, expandedCount)
                }
              })
              .catch(() => {})
            break
          }
          // 兼容旧载荷（直接携带 paths）
          const paths = payload?.paths ?? []
          if (paths.length > 0) {
            handlers.current.onDrop(paths, x, y, payload?.relPaths, expandedCount)
          }
          break
        }
        case 'native-drag-end':
          api.dragDebugLog('native-drag-end')
          setDragging(false)
          setDraggingImages(false)
          handlers.current.onNativeDragEnd?.()
          break
      }
    }

    const setup = async () => {
      try {
        // 后端把二十多个业务事件桥接成 lan-event，这里只注册一个监听器
        const off = await listen<{ event: string; payload: unknown }>('lan-event', (event) => {
          if (event.payload) handleLanEvent(event.payload.event, event.payload.payload)
        })
        if (disposed) {
          off()
          return
        }
        disposers.push(off)
        // 监听器就绪即对账一次：后端 peers-updated 只在变化时发一次，
        // 启动窗口内丢掉的上线事件靠这里主动拉快照补回
        handlers.current.onEventsReady?.()
      } catch {
        // 非 Tauri 环境下事件不可用，保持界面可展示
      }
    }

    void setup()

    return () => {
      disposed = true
      if (fileFlushTimer.current !== null) {
        window.clearTimeout(fileFlushTimer.current)
        fileFlushTimer.current = null
      }
      if (batchFlushTimer.current !== null) {
        window.clearTimeout(batchFlushTimer.current)
        batchFlushTimer.current = null
      }
      pendingBatchMessages.current.clear()
      disposers.forEach((dispose) => dispose())
    }
    // 只订阅一次，回调通过 handlers ref 取最新值，避免重渲染反复 unlisten/listen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { dragging, draggingImages }
}
