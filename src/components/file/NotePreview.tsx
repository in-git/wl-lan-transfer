import { useRef } from 'react'
import { Copy, Download, ExternalLink, Send, Star } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import FileActions, { type FileAction } from './FileActions'
import { formatTime } from '../../lib/format'
import { parseLinkText } from '../../lib/linkPreview'
import { isRichHtmlMessage, sanitizeRichHtml } from '../../lib/richHtml'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface NotePreviewProps {
  note: ChatMessage | null
  open: boolean
  onClose: () => void
  /** 便签标题，优先于默认文案显示 */
  title?: string
  /** 便签副标题，默认显示时间与设备名 */
  subtitle?: string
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
  title,
  subtitle,
  onCopy,
  onDownload,
  onSend,
  onOpenExternal,
  onOpenUrl,
  onToggleFavorite,
}: NotePreviewProps) {
  const t = useT()
  const contentRef = useRef<HTMLDivElement>(null)
  if (!note) return null

  const rich = isRichHtmlMessage(note.text)
  const html = rich ? sanitizeRichHtml(note.text ?? '') : ''
  const favorited = Boolean(note.favorited)

  const actions: FileAction[] = []
  if (onCopy) {
    actions.push({
      icon: Copy,
      label: t('common.copy'),
      tooltip: t('common.copy'),
      onClick: (event) => {
        event.currentTarget.blur()
        onCopy()
      },
    })
  }
  if (onDownload) {
    actions.push({ icon: Download, label: t('file.download'), tooltip: t('file.download'), onClick: onDownload })
  }
  if (onSend) {
    actions.push({ icon: Send, label: t('common.send'), tooltip: t('common.send'), onClick: onSend })
  }
  if (onOpenExternal) {
    actions.push({
      icon: ExternalLink,
      label: t('file.openWithSystem'),
      tooltip: t('file.openWithSystem'),
      onClick: onOpenExternal,
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent
        ref={contentRef}
        className="note-preview-dialog"
        tabIndex={-1}
        onOpenAutoFocus={(event) => {
          // 默认会把焦点放到第一个操作按钮上，触发 tooltip；改为聚焦弹窗本身
          event.preventDefault()
          contentRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{title || (rich ? t('file.richNote') : t('file.textNote'))}</DialogTitle>
          <DialogDescription>
            {subtitle ?? (
              <>
                {formatTime(note.senderTs || note.ts)}
                {note.peerName ? ` · ${note.peerName}` : ''}
              </>
            )}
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
            <pre className="note-preview-text">
              {parseLinkText(note.text ?? '').map((part, index) =>
                part.url ? (
                  <a
                    key={index}
                    className="bubble-link"
                    href={part.url}
                    onClick={(event) => {
                      event.preventDefault()
                      onOpenUrl?.(part.url as string)
                    }}
                  >
                    {part.text}
                  </a>
                ) : (
                  <span key={index}>{part.text}</span>
                ),
              )}
            </pre>
          )}
        </div>

        <div className="note-preview-actions">
          {actions.length > 0 && (
            <FileActions className="note-preview-actions-group" actions={actions} />
          )}
          {onToggleFavorite && (
            <FileActions
              className="note-preview-actions-group note-preview-star"
              actions={[
                {
                  icon: Star,
                  iconProps: { fill: favorited ? 'currentColor' : 'none' },
                  label: favorited ? t('file.unfavorite') : t('file.favorite'),
                  tooltip: favorited ? t('file.unfavorite') : t('file.favorite'),
                  onClick: onToggleFavorite,
                  className: favorited ? 'starred' : '',
                },
              ]}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
