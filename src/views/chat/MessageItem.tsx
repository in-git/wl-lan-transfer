import { useState } from 'react'
import QrCodeModal from '../../components/QrCodeModal'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import { useT } from '../../i18n'
import { formatTime } from '../../lib/format'
import MessageContextMenu from './MessageContextMenu'
import MessageItemFile from './MessageItemFile'
import MessageItemText from './MessageItemText'
import { useMessageClipboard } from './useMessageClipboard'
import type { ChatMessage } from '../../types'

interface MessageItemProps {
  message: ChatMessage
  selfName: string
  peerPlatform?: string
  peerOnline?: boolean
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onReveal: (path: string) => void
  onOpenUrl: (url: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onDownload: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onCopyImage: (path: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onToggleFavorite: (id: string) => void
  onCancelReceive: (id: string, peerId: string) => void
  onSetSendPaused: (id: string, paused: boolean) => void
  onSetReceivePaused: (id: string, paused: boolean) => void
  onSend: (message: ChatMessage) => void
  onRetrySend: (id: string) => void
}

export default function MessageItem({
  message,
  selfName,
  peerPlatform,
  peerOnline,
  onOpen,
  onOpenImage,
  onReveal,
  onOpenUrl,
  onDelete,
  onDownload,
  onSaveAs,
  onCopyImage,
  onNativeDrag,
  onToggleFavorite,
  onCancelReceive,
  onSetSendPaused,
  onSetReceivePaused,
  onSend,
  onRetrySend,
}: MessageItemProps) {
  const t = useT()
  const isOut = message.direction === 'out'
  const displayName = isOut ? selfName : message.peerName
  const time = formatTime(message.senderTs || message.ts)
  const [qrOpen, setQrOpen] = useState(false)
  const { isFile, richHtml, copyValue, copy } = useMessageClipboard(message)
  const isReceiving = isFile && !isOut && (message.status === 'receiving' || message.status === 'sending')
  const missingFiles = useMissingFiles(message.filePath ? [message.filePath] : [])
  const missing = Boolean(message.filePath && missingFiles.has(message.filePath))

  const menu = (
    <MessageContextMenu
      message={message}
      isFile={isFile}
      isOut={isOut}
      isReceiving={isReceiving}
      missing={missing}
      copyValue={copyValue}
      onCopy={() => void copy()}
      onOpen={onOpen}
      onReveal={onReveal}
      onDownload={onDownload}
      onShowQr={() => setQrOpen(true)}
      onSend={onSend}
      onToggleFavorite={onToggleFavorite}
      onCancelReceive={onCancelReceive}
      onDelete={onDelete}
    />
  )

  return (
    <>
      {isFile ? (
        <MessageItemFile
          message={message}
          displayName={displayName}
          time={time}
          isOut={isOut}
          peerPlatform={peerPlatform}
          peerOnline={peerOnline}
          missing={missing}
          menu={menu}
          onShowQr={() => setQrOpen(true)}
          onOpen={onOpen}
          onOpenImage={onOpenImage}
          onReveal={onReveal}
          onOpenUrl={onOpenUrl}
          onDownload={onDownload}
          onSaveAs={onSaveAs}
          onCopyImage={onCopyImage}
          onNativeDrag={onNativeDrag}
          onToggleFavorite={onToggleFavorite}
          onDelete={onDelete}
          onCancelReceive={onCancelReceive}
          onSetSendPaused={onSetSendPaused}
          onSetReceivePaused={onSetReceivePaused}
          onSend={onSend}
          onRetrySend={onRetrySend}
        />
      ) : (
        <MessageItemText
          message={message}
          displayName={displayName}
          time={time}
          isOut={isOut}
          menu={menu}
          richHtml={richHtml}
          onCopy={() => void copy()}
          onOpenUrl={onOpenUrl}
          onSend={onSend}
          onToggleFavorite={onToggleFavorite}
          onDelete={onDelete}
        />
      )}
      <QrCodeModal
        open={qrOpen}
        path={message.filePath ?? null}
        title={message.fileName ?? t('chat.file')}
        onClose={() => setQrOpen(false)}
      />
    </>
  )
}
