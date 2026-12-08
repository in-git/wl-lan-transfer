import { Copy, Download, ExternalLink, Send, Star } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { formatTime } from '../../lib/format'
import { isRichHtmlMessage, sanitizeRichHtml } from '../../lib/richHtml'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface NotePreviewProps {
  note: ChatMessage | null
  open: boolean
  onClose: () => void
  onCopy?: () => void
  onDownload?: () => void
  onSend?: () => void
  onOpenExternal?: () => void
  onOpenUrl?: (url: string) => void
  onToggleFavorite?: () => void
}

export default function NotePreview({
  note,
  open,
  onClose,
  onCopy,
  onDownload,
  onSend,
  onOpenExternal,
  onOpenUrl,
  onToggleFavorite,
}: NotePreviewProps) {
  const t = useT()
  if (!note) return null

  const rich = isRichHtmlMessage(note.text)
  const html = rich ? sanitizeRichHtml(note.text ?? '') : ''
  const favorited = Boolean(note.favorited)

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="note-preview-dialog">
        <DialogHeader>
          <DialogTitle>{rich ? t('file.richNote') : t('file.textNote')}</DialogTitle>
          <DialogDescription>
            {formatTime(note.senderTs || note.ts)}
            {note.peerName ? ` · ${note.peerName}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="note-preview-stage">
          {rich ? (
            <div
              className="rich-text-content"
              onClick={(event) => {
                if (!onOpenUrl) return
                const link = (event.target as HTMLElement).closest('a[href]')
                if (!link) return
                event.preventDefault()
                onOpenUrl(link.getAttribute('href') ?? '')
              }}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : (
            <pre className="note-preview-text">{note.text ?? ''}</pre>
          )}
        </div>

        <div className="note-preview-actions">
          {onCopy && (
            <button type="button" className="note-preview-action" onClick={onCopy}>
              <Copy size={14} />
              {t('common.copy')}
            </button>
          )}
          {onDownload && (
            <button type="button" className="note-preview-action" onClick={onDownload}>
              <Download size={14} />
              {t('file.download')}
            </button>
          )}
          {onSend && (
            <button type="button" className="note-preview-action" onClick={onSend}>
              <Send size={14} />
              {t('common.send')}
            </button>
          )}
          {onOpenExternal && (
            <button type="button" className="note-preview-action" onClick={onOpenExternal}>
              <ExternalLink size={14} />
              {t('file.openWithSystem')}
            </button>
          )}
          {onToggleFavorite && (
            <button
              type="button"
              className={`note-preview-action note-preview-star${favorited ? ' is-starred' : ''}`}
              onClick={onToggleFavorite}
            >
              <Star size={14} fill={favorited ? 'currentColor' : 'none'} />
              {favorited ? t('file.unfavorite') : t('file.favorite')}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
