import {
  CircleStop,
  Copy,
  ExternalLink,
  FolderOpen,
  QrCode,
  Save,
  Send,
  Star,
  Trash2,
  Undo2,
} from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '../../components/ui/context-menu'
import { fileKind, fileTier } from '../../lib/format'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface MessageContextMenuProps {
  message: ChatMessage
  isFile: boolean
  isOut: boolean
  isReceiving: boolean
  missing: boolean
  copyValue: string
  onCopy: () => void
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onShowQr: () => void
  onSend: (message: ChatMessage) => void
  onToggleFavorite: (id: string) => void
  onCancelReceive: (id: string, peerId: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
}

/** 消息右键菜单 */
export default function MessageContextMenu({
  message,
  isFile,
  isOut,
  isReceiving,
  missing,
  copyValue,
  onCopy,
  onOpen,
  onReveal,
  onSaveAs,
  onShowQr,
  onSend,
  onToggleFavorite,
  onCancelReceive,
  onDelete,
}: MessageContextMenuProps) {
  const t = useT()
  // 大文件卡片传输中：只提供取消，不提供删除；取消 / 失败后才恢复删除入口
  const kind = fileKind(message.fileName)
  const largeTransferActive =
    isFile &&
    fileTier(message.fileSize ?? 0) === 'large' &&
    kind !== 'image' &&
    kind !== 'video' &&
    kind !== 'audio' &&
    (message.status === 'sending' ||
      message.status === 'receiving' ||
      message.status === 'paused')
  const showCancelTransfer = isReceiving || largeTransferActive
  // 已取消的消息仅保留删除，不提供打开 / 另存为 / 分享 / 收藏等操作
  const canceled = message.status === 'canceled'
  const isRemoteImport = message.kind === 'remote_import'

  return (
    <ContextMenuContent>
      {!isFile && !isRemoteImport && (
        <>
          <ContextMenuItem disabled={!copyValue} onSelect={onCopy}>
            <Copy size={14} />
            {t('chat.copyText')}
          </ContextMenuItem>
          <ContextMenuItem disabled={!message.text} onSelect={() => onSend(message)}>
            <Send size={14} />
            {t('common.send')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onToggleFavorite(message.id)}>
            <Star size={14} fill={message.favorited ? 'currentColor' : 'none'} />
            {message.favorited ? t('chat.unfavorite') : t('chat.favorite')}
          </ContextMenuItem>
        </>
      )}

      {isFile && !canceled && (
        <>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (message.filePath && !missing) onOpen(message.filePath)
            }}
          >
            <ExternalLink size={14} />
            {t('chat.openFile')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (message.filePath && !missing) onReveal(message.filePath)
            }}
          >
            <FolderOpen size={14} />
            {t('chat.showInFolder')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (message.filePath && !missing) {
                onSaveAs(message.filePath, message.fileName ?? undefined)
              }
            }}
          >
            <Save size={14} />
            {t('chat.saveAs')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (!missing) onShowQr()
            }}
          >
            <QrCode size={14} />
            {t('chat.qrCode')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => onSend(message)}
          >
            <Send size={14} />
            {t('common.send')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => onToggleFavorite(message.id)}
          >
            <Star size={14} fill={message.favorited ? 'currentColor' : 'none'} />
            {message.favorited ? t('chat.unfavorite') : t('chat.favorite')}
          </ContextMenuItem>
          {showCancelTransfer && (
            <ContextMenuItem
              destructive
              onSelect={() => onCancelReceive(message.id, message.peerId)}
            >
              <CircleStop size={14} />
              {isOut ? t('common.cancel') : t('chat.cancelReceive')}
            </ContextMenuItem>
          )}
        </>
      )}

      {(isRemoteImport || canceled || !message.favorited) && !largeTransferActive && (
        <>
          {!isRemoteImport && !canceled && <ContextMenuSeparator />}
          {!isRemoteImport && isOut && !canceled && (
            <ContextMenuItem onSelect={() => onDelete(message.id, message.peerId, true)}>
              <Undo2 size={14} />
              {t('chat.recall')}
            </ContextMenuItem>
          )}
          <ContextMenuItem destructive onSelect={() => onDelete(message.id, message.peerId, false)}>
            <Trash2 size={14} />
            {t('common.delete')}
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  )
}
