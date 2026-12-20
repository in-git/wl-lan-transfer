import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Check, Copy, Download, ExternalLink, Maximize2, Minimize2, PencilLine, Send, Star } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  focusDialogContent,
} from '../ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import FileActions, { type FileAction } from './FileActions'
import { formatTime } from '../../lib/format'
import { parseLinkText } from '../../lib/linkPreview'
import { looksLikeMarkdown, markdownToHtml } from '../../lib/markdown'
import { isRichHtmlMessage, sanitizeRichHtml } from '../../lib/richHtml'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

/** 预览窗口最大化状态持久化键 */
const NOTE_PREVIEW_MAX_KEY = 'lanlink.notePreview.maximized'

interface NotePreviewProps {
  note: ChatMessage | null
  open: boolean
  onClose: () => void
  /** 便签标题，优先于默认文案显示 */
  title?: string
  /** 便签副标题，默认显示时间与设备名 */
  subtitle?: string
  onCopy?: () => void
  onEdit?: () => void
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
  onEdit,
  onDownload,
  onSend,
  onOpenExternal,
  onOpenUrl,
  onToggleFavorite,
}: NotePreviewProps) {
  const t = useT()
  const [maximized, setMaximized] = useState(
    () => localStorage.getItem(NOTE_PREVIEW_MAX_KEY) === '1',
  )
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    setCopied(false)
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
  }, [open, note?.id])

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    },
    [],
  )

  if (!note) return null

  const toggleMaximized = () => {
    const next = !maximized
    setMaximized(next)
    localStorage.setItem(NOTE_PREVIEW_MAX_KEY, next ? '1' : '0')
  }

  const rich = isRichHtmlMessage(note.text)
  const markdown = !rich && looksLikeMarkdown(note.text)
  const html = rich
    ? sanitizeRichHtml(note.text ?? '')
    : markdown
      ? markdownToHtml(note.text ?? '')
      : ''
  const favorited = Boolean(note.favorited)
  const contentLabel =
    title || (rich || markdown ? t('file.richNote') : t('file.textNote'))

  const openLink = (event: MouseEvent<HTMLDivElement>) => {
    if (!onOpenUrl) return
    const link = (event.target as HTMLElement).closest('a[href]')
    if (!link) return
    event.preventDefault()
    onOpenUrl(link.getAttribute('href') ?? '')
  }

  const actions: FileAction[] = []
  if (onEdit) {
    actions.push({
      icon: PencilLine,
      label: t('favorite.edit'),
      tooltip: t('favorite.edit'),
      onClick: onEdit,
    })
  }
  if (onCopy) {
    actions.push({
      icon: copied ? Check : Copy,
      label: copied ? t('common.copied') : t('common.copy'),
      tooltip: copied ? t('common.copied') : t('common.copy'),
      className: copied ? 'copied' : undefined,
      onClick: (event) => {
        event.currentTarget.blur()
        onCopy()
        setCopied(true)
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => {
          copyTimerRef.current = null
          setCopied(false)
        }, 1500)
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
        className={`flex flex-col gap-3 max-w-none ${
          maximized ? 'h-[90vh] w-[90vw] p-6' : 'w-[min(92vw,760px)] max-h-[84vh]'
        }`}
        tabIndex={-1}
        onOpenAutoFocus={focusDialogContent}
        closeActions={
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="note-preview-maximize"
                aria-label={maximized ? t('common.restore') : t('common.maximize')}
                onClick={toggleMaximized}
              >
                {maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {maximized ? t('common.restore') : t('common.maximize')}
            </TooltipContent>
          </Tooltip>
        }
      >
        <DialogHeader className="pr-[60px]">
          <DialogTitle>{contentLabel}</DialogTitle>
          <DialogDescription>
            {subtitle ?? (
              <>
                {formatTime(note.senderTs || note.ts)}
                {note.peerName ? ` · ${note.peerName}` : ''}
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div
          className="note-preview-stage"
          role="region"
          aria-label={contentLabel}
          tabIndex={0}
        >
          {rich || markdown ? (
            <div
              className={`rich-text-content relative text-[14px] leading-[1.65] whitespace-normal break-all text-foreground [overflow-wrap:anywhere]${markdown ? ' markdown-body' : ''}`}
              onClick={openLink}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          ) : (
            <div className="note-preview-text">
              {parseLinkText(note.text ?? '').map((part, index) =>
                part.url ? (
                  <a
                    key={index}
                    className="bubble-link text-primary underline underline-offset-2 cursor-pointer"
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
            </div>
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
