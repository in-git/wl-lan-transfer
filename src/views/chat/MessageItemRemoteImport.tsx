import { FolderOpen } from 'lucide-react'
import Avatar from '../../components/Avatar'
import CardBusyOverlay from '../../components/ui/card-busy-overlay'
import { ContextMenu, ContextMenuTrigger } from '../../components/ui/context-menu'
import type { ChatMessage } from '../../types'
import type { ReactNode } from 'react'

interface MessageItemRemoteImportProps {
  message: ChatMessage
  displayName: string
  time: string
  isOut: boolean
  menu: ReactNode
  deleting?: boolean
}

/** 共享方收到的远程迁入统计卡片：一次共享授权内始终更新同一条消息 */
export default function MessageItemRemoteImport({
  message,
  displayName,
  time,
  isOut,
  menu,
  deleting = false,
}: MessageItemRemoteImportProps) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={`msg-row flex items-start gap-2 mb-4 animate-[spring-in_320ms_var(--spring)_both] ${isOut ? 'out flex-row-reverse' : 'in'}`}
          data-message-ids={message.id}
        >
          <Avatar name={displayName} size={36} />
          <div className={`msg-body relative flex min-w-0 max-w-[min(560px,78%)] flex-col ${isOut ? 'items-end' : 'items-start'}`}>
            <div className={`msg-meta mx-1 mt-0 mb-1 text-[12px] text-muted-foreground${isOut ? ' text-right' : ''}`}>
              {isOut ? (
                <>
                  <span className="msg-time">{time} · </span>
                  {displayName}
                </>
              ) : (
                <>
                  {displayName}
                  <span className="msg-time"> · {time}</span>
                </>
              )}
            </div>
            <div className={`msg-hover-zone${isOut ? ' out' : ''}`}>
              <div className={`bubble remote-import-card inline-flex w-fit max-w-full items-center gap-2 relative rounded-[12px] border px-3 py-2 text-[14px] leading-[1.6] break-all [overflow-wrap:anywhere] whitespace-normal ${isOut ? 'bg-bubble-out text-white border-transparent' : 'bg-card border-separator'}`}>
                <FolderOpen size={16} className={`remote-import-card-icon shrink-0 ${isOut ? 'text-white' : 'text-primary'}`} />
                <span>{message.text}</span>
              </div>
              <CardBusyOverlay active={deleting} />
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      {!deleting && menu}
    </ContextMenu>
  )
}
