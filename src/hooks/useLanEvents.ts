import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import type {
  ChatMessage,
  MessagesClearedEvent,
  Peer,
  RemoteAccessIncomingRequest,
  RemoteAccessStateEvent,
  RemoteDownloadEvent,
  RemoteSharedAccessState,
  SharedActivityEntry,
  SharedDownloadEvent,
  TransferEvent,
  TrustIncomingRequest,
  TrustRevokedEvent,
  TrustResultEvent,
} from '../types'
import { playIncomingSound } from '../lib/sound'

/** 同一批次提醒记录的保留时间 */
const BATCH_NOTICE_TTL = 600_000
/** 未携带批次 ID 时，同设备多文件只提醒一次的时间窗口 */
const PEER_NOTICE_WINDOW = 1_500

interface LanEventsOptions {
  onPeers: (peers: Peer[]) => void
  onMessage: (message: ChatMessage) => void
  onRemoved: (id: string) => void
  onCleared: (event: MessagesClearedEvent) => void
  onTransfer: (event: TransferEvent) => void
  onNotice: (text: string) => void
  onTrustRequest: (request: TrustIncomingRequest) => void
  onTrustResult: (result: TrustResultEvent) => void
  onTrustCancel: (requestId: string) => void
  onTrustRevoked: (event: TrustRevokedEvent) => void
  onAccessRequest: (request: RemoteAccessIncomingRequest) => void
  onAccessState: (state: RemoteAccessStateEvent) => void
  onAccessShared: (state: RemoteSharedAccessState) => void
  onRemoteDownload: (event: RemoteDownloadEvent) => void
  onSharedDownload: (event: SharedDownloadEvent) => void
  onSharedActivity: (entry: SharedActivityEntry) => void
  onDrop: (paths: string[], screenX: number, screenY: number) => void
  /** 外部文件拖拽移动时上报屏幕坐标（来自主窗口自定义 drop target） */
  onDragOver?: (screenX: number, screenY: number) => void
  /** 原生拖拽结束（放下或取消） */
  onNativeDragEnd?: () => void
}

/** 订阅后端事件；主窗口自定义 drop target 负责解析外部文件并上报路径 */
export function useLanEvents({
  onPeers,
  onMessage,
  onRemoved,
  onCleared,
  onTransfer,
  onNotice,
  onTrustRequest,
  onTrustResult,
  onTrustCancel,
  onTrustRevoked,
  onAccessRequest,
  onAccessState,
  onAccessShared,
  onRemoteDownload,
  onSharedDownload,
  onSharedActivity,
  onDrop,
  onDragOver,
  onNativeDragEnd,
}: LanEventsOptions): boolean {
  const [dragging, setDragging] = useState(false)
  /** 已提醒过的文件批次，同一批多文件只响一次 */
  const playedBatches = useRef(new Map<string, number>())
  /** 无批次 ID 时的同设备提醒节流时间 */
  const lastSoundAt = useRef(new Map<string, number>())

  useEffect(() => {
    let disposed = false
    const disposers: Array<() => void> = []

    const setup = async () => {
      try {
        const offPeers = await listen<Peer[]>('peers-updated', (event) => onPeers(event.payload))
        const offMessage = await listen<ChatMessage>('chat-message', (event) => {
          const payload = event.payload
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
          onMessage(payload)
        })
        const offRemoved = await listen<string>('message-removed', (event) =>
          onRemoved(event.payload),
        )
        const offCleared = await listen<MessagesClearedEvent>('messages-cleared', (event) =>
          onCleared(event.payload),
        )
        const offTransfer = await listen<TransferEvent>('transfer', (event) =>
          onTransfer(event.payload),
        )
        const offNotice = await listen<string>('notice', (event) => onNotice(event.payload))
        const offTrustRequest = await listen<TrustIncomingRequest>('trust-request', (event) =>
          onTrustRequest(event.payload),
        )
        const offTrustResult = await listen<TrustResultEvent>('trust-result', (event) =>
          onTrustResult(event.payload),
        )
        const offTrustCancel = await listen<string>('trust-cancel', (event) =>
          onTrustCancel(event.payload),
        )
        const offTrustRevoked = await listen<TrustRevokedEvent>('trust-revoked', (event) =>
          onTrustRevoked(event.payload),
        )
        const offAccessRequest = await listen<RemoteAccessIncomingRequest>(
          'access-request',
          (event) => onAccessRequest(event.payload),
        )
        const offAccessState = await listen<RemoteAccessStateEvent>('access-state', (event) =>
          onAccessState(event.payload),
        )
        const offAccessShared = await listen<RemoteSharedAccessState>(
          'access-shared',
          (event) => onAccessShared(event.payload),
        )
        const offRemoteDownload = await listen<RemoteDownloadEvent>('remote-download', (event) =>
          onRemoteDownload(event.payload),
        )
        const offSharedDownload = await listen<SharedDownloadEvent>('shared-download', (event) =>
          onSharedDownload(event.payload),
        )
        const offSharedActivity = await listen<SharedActivityEntry>('shared-activity', (event) =>
          onSharedActivity(event.payload),
        )

        const offExternalDrag = await listen<string>('external-drag', (event) => {
          setDragging(event.payload === 'enter')
        })
        const offExternalDragOver = await listen<{ x?: number; y?: number }>(
          'external-drag-over',
          (event) => {
            setDragging(true)
            onDragOver?.(event.payload?.x ?? 0, event.payload?.y ?? 0)
          },
        )
        const offExternalDrop = await listen<{ paths?: string[]; x?: number; y?: number }>(
          'external-drop',
          (event) => {
            setDragging(false)
            const paths = event.payload?.paths ?? []
            if (paths.length > 0) onDrop(paths, event.payload?.x ?? 0, event.payload?.y ?? 0)
          },
        )
        const offNativeDragEnd = await listen('native-drag-end', () => {
          setDragging(false)
          onNativeDragEnd?.()
        })
        const offNativeDragLog = await listen<string>('native-drag-log', (event) => {
          onNotice(`[drag] ${event.payload}`)
        })
        // 后端上传调试日志转发到 devtools 控制台
        const offUploadLog = await listen<string>('upload-log', (event) => {
          console.log(event.payload)
        })

        if (disposed) {
          offPeers()
          offMessage()
          offRemoved()
          offCleared()
          offTransfer()
          offNotice()
          offTrustRequest()
          offTrustResult()
          offTrustCancel()
          offTrustRevoked()
          offAccessRequest()
          offAccessState()
          offAccessShared()
          offRemoteDownload()
          offSharedDownload()
          offSharedActivity()
          offExternalDrag()
          offExternalDragOver()
          offExternalDrop()
          offNativeDragEnd()
          offNativeDragLog()
          offUploadLog()
          return
        }
        disposers.push(
          offPeers,
          offMessage,
          offRemoved,
          offCleared,
          offTransfer,
          offNotice,
          offTrustRequest,
          offTrustResult,
          offTrustCancel,
          offTrustRevoked,
          offAccessRequest,
          offAccessState,
          offAccessShared,
          offRemoteDownload,
          offSharedDownload,
          offSharedActivity,
          offExternalDrag,
          offExternalDragOver,
          offExternalDrop,
          offNativeDragEnd,
          offNativeDragLog,
          offUploadLog,
        )
      } catch {
        // 非 Tauri 环境下事件不可用，保持界面可展示
      }
    }

    void setup()

    return () => {
      disposed = true
      disposers.forEach((dispose) => dispose())
    }
  }, [
    onCleared,
    onDragOver,
    onDrop,
    onMessage,
    onNativeDragEnd,
    onNotice,
    onPeers,
    onRemoved,
    onTransfer,
    onTrustCancel,
    onTrustRevoked,
    onTrustRequest,
    onTrustResult,
    onAccessRequest,
    onAccessState,
    onAccessShared,
    onRemoteDownload,
    onSharedDownload,
    onSharedActivity,
  ])

  return dragging
}
