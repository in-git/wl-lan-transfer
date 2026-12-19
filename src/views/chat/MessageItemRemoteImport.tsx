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
          className={`msg-row ${isOut ? 'out' : 'in'}`}
          data-message-ids={message.id}
        >
          <Avatar name={displayName} size={36} />
          <div className="msg-body">
            <div className="msg-meta">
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
              <div className="bubble remote-import-card">
                <FolderOpen size={16} className="remote-import-card-icon" />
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
