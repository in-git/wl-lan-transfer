import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { WebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { ChatMessage, MessagesClearedEvent, Peer, TransferEvent } from '../types'
import { api } from '../lib/api'
import { playIncomingSound } from '../lib/sound'

const isDesktop = !/Android/i.test(navigator.userAgent)
const internalDragMime = 'application/x-lanlink-files'

interface LanEventsOptions {
  onPeers: (peers: Peer[]) => void
  onMessage: (message: ChatMessage) => void
  onRemoved: (id: string) => void
  onCleared: (event: MessagesClearedEvent) => void
  onTransfer: (event: TransferEvent) => void
  onNotice: (text: string) => void
  onDrop: (paths: string[], screenX: number, screenY: number) => void
  /** 外部文件拖拽移动时上报屏幕坐标（来自透明捕获窗口） */
  onDragOver?: (screenX: number, screenY: number) => void
  /** 原生拖拽结束（放下或取消） */
  onNativeDragEnd?: () => void
}

/** 订阅后端事件；主窗口用 H5 拖拽检测外部文件，透明窗口负责拿到真实路径 */
export function useLanEvents({
  onPeers,
  onMessage,
  onRemoved,
  onCleared,
  onTransfer,
  onNotice,
  onDrop,
  onDragOver,
  onNativeDragEnd,
}: LanEventsOptions): boolean {
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    let disposed = false
    const disposers: Array<() => void> = []

    const hideDropWindow = () => {
      if (isDesktop) void api.hideDropWindow().catch(() => {})
    }

    const setup = async () => {
      try {
        const offPeers = await listen<Peer[]>('peers-updated', (event) => onPeers(event.payload))
        const offMessage = await listen<ChatMessage>('chat-message', (event) => {
          if (event.payload.direction === 'in') playIncomingSound()
          onMessage(event.payload)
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

        // Windows 自定义 drop target 挂在透明捕获窗口上，解析虚拟文件/位图后转发路径
        const offExternalDrag = await listen<string>('external-drag', (event) => {
          const entering = event.payload === 'enter'
          setDragging(entering)
          if (!entering) hideDropWindow()
        })
        const offExternalDragOver = await listen<{ x?: number; y?: number }>(
          'external-drag-over',
          (event) => {
            setDragging(true)
            onDragOver?.(event.payload?.x ?? 0, event.payload?.y ?? 0)
          },
        )
        const offExternalDrop = await listen<{ paths?: string[]; x?: number; y?: number }>('external-drop', (event) => {
          setDragging(false)
          hideDropWindow()
          const paths = event.payload?.paths ?? []
          if (paths.length > 0) onDrop(paths, event.payload?.x ?? 0, event.payload?.y ?? 0)
        })
        // 原生拖拽结束（放下或取消）后收起透明拖放窗口，避免残留遮挡界面
        const offNativeDragEnd = await listen('native-drag-end', () => {
          setDragging(false)
          hideDropWindow()
          onNativeDragEnd?.()
        })
        const offNativeDragLog = await listen<string>('native-drag-log', (event) => {
          onNotice(`[drag] ${event.payload}`)
        })

        if (disposed) {
          offPeers()
          offMessage()
          offRemoved()
          offCleared()
          offTransfer()
          offNotice()
          offExternalDrag()
          offExternalDragOver()
          offExternalDrop()
          offNativeDragEnd()
          offNativeDragLog()
          return
        }
        disposers.push(
          offPeers,
          offMessage,
          offRemoved,
          offCleared,
          offTransfer,
          offNotice,
          offExternalDrag,
          offExternalDragOver,
          offExternalDrop,
          offNativeDragEnd,
          offNativeDragLog,
        )

        if (!isDesktop) return

        // H5 拖拽只负责识别外部文件并唤起透明捕获窗口；内部拖拽带自定义 MIME（即使同时带 File 对象），不会触发
        const isInternalDrag = (event: DragEvent) =>
          event.dataTransfer?.types.includes(internalDragMime) ?? false
        const onDragEnter = (event: DragEvent) => {
          if (isInternalDrag(event) || !event.dataTransfer?.types.includes('Files')) return
          setDragging(true)
          void api.showDropWindow().catch(() => {})
        }
        const onWindowDragOver = (event: DragEvent) => {
          if (isInternalDrag(event) || !event.dataTransfer?.types.includes('Files')) return
          event.preventDefault()
        }
        window.addEventListener('dragenter', onDragEnter)
        window.addEventListener('dragover', onWindowDragOver)
        if (disposed) {
          window.removeEventListener('dragenter', onDragEnter)
          window.removeEventListener('dragover', onWindowDragOver)
        } else {
          disposers.push(() => window.removeEventListener('dragenter', onDragEnter))
          disposers.push(() => window.removeEventListener('dragover', onWindowDragOver))
        }

        try {
          const dropWindow = await WebviewWindow.getByLabel('drop-catcher')
          if (!dropWindow) return
          const offDrop = await dropWindow.onDragDropEvent((event) => {
            const payload = event.payload
            if (payload.type === 'enter' || payload.type === 'over') {
              setDragging(true)
            } else if (payload.type === 'leave') {
              setDragging(false)
              hideDropWindow()
            } else if (payload.type === 'drop') {
              setDragging(false)
              hideDropWindow()
              if (payload.paths.length > 0) {
                const pos = (payload as any).position as { x: number; y: number } | undefined
                // Tauri onDragDropEvent 的 position 是窗口客户区坐标，需要转换为屏幕坐标
                // 近似用 window.screenX / window.screenY 偏移；如果没有 position 就传 0
                onDrop(
                  payload.paths,
                  pos ? window.screenX + pos.x : 0,
                  pos ? window.screenY + pos.y : 0,
                )
              }
            }
          })
          if (disposed) offDrop()
          else disposers.push(offDrop)
        } catch {
          // 非 Windows 或拖拽不可用时忽略，仍可通过「发送文件」按钮选择文件
        }
      } catch {
        // 非 Tauri 环境下事件不可用，保持界面可展示
      }
    }

    void setup()

    return () => {
      disposed = true
      disposers.forEach((dispose) => dispose())
    }
  }, [onCleared, onDragOver, onDrop, onMessage, onNativeDragEnd, onNotice, onPeers, onRemoved, onTransfer])

  return dragging
}
