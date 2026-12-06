import { Copy, Download, ExternalLink, Send, Star } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { formatTime } from '../lib/format'
import { isRichHtmlMessage, sanitizeRichHtml } from '../lib/richHtml'
import type { ChatMessage } from '../types'

interface NotePreviewProps {
  note: ChatMessage | null
  open: boolean
  onClose: () => void
  onCopy?: () => void
  onDownload?: () => void
  onSend?: () => void
  onOpenExternal?: () => void
  onToggleStar?: () => void
}

export default function NotePreview({
  note,
  open,
  onClose,
  onCopy,
  onDownload,
  onSend,
  onOpenExternal,
  onToggleStar,
}: NotePreviewProps) {
  if (!note) return null

  const rich = isRichHtmlMessage(note.text)
  const html = rich ? sanitizeRichHtml(note.text ?? '') : ''
  const starred = Boolean(note.starred)

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="note-preview-dialog">
        <DialogHeader>
          <DialogTitle>{rich ? '富文本便签' : '文本便签'}</DialogTitle>
          <DialogDescription>
            {formatTime(note.senderTs || note.ts)}
            {note.peerName ? ` · ${note.peerName}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="note-preview-stage">
          {rich ? (
            <div className="rich-text-content" dangerouslySetInnerHTML={{ __html: html }} />
          ) : (
            <pre className="note-preview-text">{note.text ?? ''}</pre>
          )}
        </div>

        <div className="note-preview-actions">
          {onCopy && (
            <button type="button" className="note-preview-action" onClick={onCopy}>
              <Copy size={14} />
              复制
            </button>
          )}
          {onDownload && (
            <button type="button" className="note-preview-action" onClick={onDownload}>
              <Download size={14} />
              下载
            </button>
          )}
          {onSend && (
            <button type="button" className="note-preview-action" onClick={onSend}>
              <Send size={14} />
              发送
            </button>
          )}
          {onOpenExternal && (
            <button type="button" className="note-preview-action" onClick={onOpenExternal}>
              <ExternalLink size={14} />
              系统打开
            </button>
          )}
          {onToggleStar && (
            <button
              type="button"
              className={`note-preview-action note-preview-star${starred ? ' is-starred' : ''}`}
              onClick={onToggleStar}
            >
              <Star size={14} fill={starred ? 'currentColor' : 'none'} />
              {starred ? '取消重要' : '标记重要'}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
