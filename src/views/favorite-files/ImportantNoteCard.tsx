import { useEffect, useRef, useState, type RefObject } from 'react'
import { Check, Copy, Download, GripVertical, PencilLine, Send, Star, Trash2 } from 'lucide-react'
import { Reorder } from 'framer-motion'
import FileActions from '../../components/file/FileActions'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { formatTime } from '../../lib/format'
import { NOTE_COLORS, type NoteColorId } from '../../lib/noteColors'
import { findVideoLinkUrl } from '../../lib/linkPreview'
import { looksLikeMarkdown, markdownToHtml } from '../../lib/markdown'
import { isRichHtmlMessage, sanitizeRichHtml } from '../../lib/richHtml'
import { useT } from '../../i18n'
import ImportantNoteMedia from './ImportantNoteMedia'
import { firstLine, noteColor, noteText } from './helpers'
import type { ChatMessage, Note } from '../../types'

/** Reorder.Item 放下后默认按 inertia 缓慢回位，改成 tween 才能精确控制为 0.2s */
const reorderDropTransition = {
  type: 'tween',
  duration: 0.2,
  ease: 'easeOut',
  min: 0,
  max: 0,
}

interface ImportantNoteCardProps {
  note: Note
  favoriteMessages?: ChatMessage[]
  colorMenuId: string | null
  onColorMenuChange: (id: string | null) => void
  reorderDragging: RefObject<boolean>
  onReorderStart: () => void
  onReorderEnd: () => void
  onPreview: (note: Note) => void
  onEdit: (note: Note) => void
  onCopy: (note: Note) => void
  onDownload: (note: Note) => void
  onSend: (note: Note) => void
  onDeleteNote: (note: Note) => void
  onChangeNoteColor: (id: string, color: string) => void
}

export default function ImportantNoteCard({
  note,
  favoriteMessages,
  colorMenuId,
  onColorMenuChange,
  reorderDragging,
  onReorderStart,
  onReorderEnd,
  onPreview,
  onEdit,
  onCopy,
  onDownload,
  onSend,
  onDeleteNote,
  onChangeNoteColor,
}: ImportantNoteCardProps) {
  const t = useT()
  const colorLabel = (color: NoteColorId) => t(`favorite.color.${color}`)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    },
    [],
  )

  const rich = isRichHtmlMessage(note.content)
  const markdownHtml = !rich && looksLikeMarkdown(note.content) ? markdownToHtml(note.content) : ''
  const text = noteText(note)
  const color = noteColor(note)
  const title = note.title.trim()
  const isVideoNote = Boolean(findVideoLinkUrl(text))
  const displayTitle = title || firstLine(text)
  const sourceName =
    note.sourceName?.trim() ||
    favoriteMessages?.find((message) => message.id === note.sourceMessageId)?.peerName?.trim() ||
    ''

  return (
    <ContextMenu
      open={colorMenuId === note.id}
      onOpenChange={(open) => onColorMenuChange(open ? note.id : null)}
    >
      <ContextMenuTrigger asChild>
        <Reorder.Item
          value={note.id}
          as="div"
          layout="position"
          whileDrag={{ opacity: 0.45 }}
          dragTransition={reorderDropTransition}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className={`important-note note-color-${color}`}
          onDragStart={onReorderStart}
          onDragEnd={onReorderEnd}
        >
          {!isVideoNote && (
            <div className="important-note-head">
              <span className="important-note-grip" aria-hidden="true">
                <GripVertical size={13} />
              </span>
              <span className="important-note-title" title={displayTitle}>
                {displayTitle}
              </span>
            </div>
          )}
          <div
            className="important-note-body"
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!reorderDragging.current) onPreview(note)
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              onPreview(note)
            }}
          >
            <ImportantNoteMedia note={note} text={text} onDeleteNote={onDeleteNote}>
              {rich ? (
                <div
                  className="important-note-rich rich-text-content relative text-[14px] leading-[1.65] whitespace-normal break-all text-foreground [overflow-wrap:anywhere]"
                  dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(note.content) }}
                />
              ) : markdownHtml ? (
                <div
                  className="important-note-rich rich-text-content relative text-[14px] leading-[1.65] whitespace-normal break-all text-foreground [overflow-wrap:anywhere] markdown-body"
                  dangerouslySetInnerHTML={{ __html: markdownHtml }}
                />
              ) : text ? (
                <div className="important-note-text">
                  {text.length > 200 ? `${text.slice(0, 200).trimEnd()}…` : text}
                </div>
              ) : null}
            </ImportantNoteMedia>
          </div>
          <div className="important-note-footer">
            <div className="important-note-meta">
              {sourceName ? (
                <>
                  <span title={sourceName}>{t('task.fromPeer', { name: sourceName })}</span>
                  <span className="important-note-dot">·</span>
                </>
              ) : null}
              <span>{formatTime(note.createdAt)}</span>
              <span className="important-note-dot">·</span>
              <span>{t('chat.charCount', { count: text.length })}</span>
            </div>
            <div className="important-note-actions">
              <FileActions
                actions={[
                  {
                    icon: PencilLine,
                    label: t('favorite.edit'),
                    tooltip: t('favorite.edit'),
                    onClick: () => onEdit(note),
                  },
                  {
                    icon: copied ? Check : Copy,
                    label: copied ? t('common.copied') : t('favorite.copyNote'),
                    tooltip: copied ? t('common.copied') : '',
                    className: copied ? 'copied' : undefined,
                    onClick: () => {
                      onCopy(note)
                      setCopied(true)
                      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
                      copyTimerRef.current = window.setTimeout(() => {
                        copyTimerRef.current = null
                        setCopied(false)
                      }, 1500)
                    },
                  },
                  {
                    icon: Download,
                    label: t('favorite.downloadNote'),
                    tooltip: t('favorite.downloadNoteHint'),
                    onClick: () => onDownload(note),
                  },
                  {
                    icon: Send,
                    label: t('favorite.sendNote'),
                    tooltip: t('favorite.sendNoteHint'),
                    onClick: () => onSend(note),
                  },
                ]}
              />
              {!isVideoNote && (
                <span className="important-note-extra">
                  <FileActions
                    actions={
                      note.source === 'message'
                        ? [
                            {
                              icon: Star,
                              iconProps: { fill: 'currentColor' },
                              label: t('favorite.unfavorite'),
                              tooltip: t('favorite.unfavorite'),
                              onClick: () => onDeleteNote(note),
                              className: 'starred',
                            },
                          ]
                        : [
                            {
                              icon: Trash2,
                              label: t('common.delete'),
                              tooltip: t('common.delete'),
                              onClick: () => onDeleteNote(note),
                            },
                          ]
                    }
                  />
                </span>
              )}
            </div>
          </div>
          <span className="important-note-fold" aria-hidden="true" />
        </Reorder.Item>
      </ContextMenuTrigger>
      <ContextMenuContent className="note-color-menu">
        <div className="note-color-menu-title">{t('favorite.noteColor')}</div>
        <div className="note-color-menu-grid">
          {NOTE_COLORS.map((item) => (
            <Tooltip key={item.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className={`note-color-swatch${item.id === color ? ' active' : ''}`}
                  style={{ background: item.swatch }}
                  aria-label={colorLabel(item.id)}
                  onClick={() => {
                    onChangeNoteColor(note.id, item.id)
                    onColorMenuChange(null)
                  }}
                />
              </TooltipTrigger>
              <TooltipContent>{colorLabel(item.id)}</TooltipContent>
            </Tooltip>
          ))}
        </div>
      </ContextMenuContent>
    </ContextMenu>
  )
}
