import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { ChatMessage, Peer, TransferEvent } from '../types'
import { playIncomingSound } from '../lib/sound'

interface LanEventsOptions {
  onPeers: (peers: Peer[]) => void
  onMessage: (message: ChatMessage) => void
  onRemoved: (id: string) => void
  onCleared: (peerId: string) => void
  onTransfer: (event: TransferEvent) => void
  onNotice: (text: string) => void
  onDrop: (paths: string[]) => void
}

/** 订阅后端事件与窗口文件拖拽，返回当前是否正在拖拽文件 */
export function useLanEvents({
  onPeers,
  onMessage,
  onRemoved,
  onCleared,
  onTransfer,
  onNotice,
  onDrop,
}: LanEventsOptions): boolean {
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    let disposed = false
    const disposers: Array<() => void> = []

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
        const offCleared = await listen<string>('messages-cleared', (event) =>
          onCleared(event.payload),
        )
        const offTransfer = await listen<TransferEvent>('transfer', (event) =>
          onTransfer(event.payload),
        )
        const offNotice = await listen<string>('notice', (event) => onNotice(event.payload))
        // Windows 端由自定义 drop target 解析图片/虚拟文件后转发本地路径
        const offExternalDrag = await listen<string>('external-drag', (event) =>
          setDragging(event.payload === 'enter'),
        )
        const offExternalDrop = await listen<{ paths?: string[] }>('external-drop', (event) => {
          setDragging(false)
          const paths = event.payload?.paths ?? []
          if (paths.length > 0) onDrop(paths)
        })

        if (disposed) {
          offPeers()
          offMessage()
          offRemoved()
          offCleared()
          offTransfer()
          offNotice()
          offExternalDrag()
          offExternalDrop()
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
          offExternalDrop,
        )

        try {
          const offDrop = await getCurrentWebview().onDragDropEvent((event) => {
            const payload = event.payload
            if (payload.type === 'enter' || payload.type === 'over') {
              setDragging(true)
            } else if (payload.type === 'leave') {
              setDragging(false)
            } else if (payload.type === 'drop') {
              setDragging(false)
              if (payload.paths.length > 0) onDrop(payload.paths)
            }
          })
          if (disposed) offDrop()
          else disposers.push(offDrop)
        } catch {
          // 拖拽不可用时忽略，仍可通过「发送文件」按钮选择文件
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
  }, [onCleared, onDrop, onMessage, onNotice, onPeers, onRemoved, onTransfer])

  return dragging
}
