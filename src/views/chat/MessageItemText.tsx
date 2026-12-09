import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Copy, Send, Star, Undo2 } from 'lucide-react'
import Avatar from '../../components/Avatar'
import NotePreview from '../../components/file/NotePreview'
import FileActions from '../../components/file/FileActions'
import IconActionBar from '../../components/ui/icon-action-bar'
import {
  ContextMenu,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import { parseLinkText } from '../../lib/linkPreview'
import { isRichHtmlMessage, plainTextFromRichHtml } from '../../lib/richHtml'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'
import type { ReactNode } from 'react'

/** 文本消息超过该高度时折叠，并显示「展开全文」 */
const TEXT_CLAMP_HEIGHT = 200

interface MessageItemTextProps {
  message: ChatMessage
  displayName: string
  time: string
  isOut: boolean
  menu: ReactNode
  richHtml: string
  onCopy: () => void
  onOpenUrl: (url: string) => void
  onSend: (message: ChatMessage) => void
  onToggleFavorite: (id: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
}

/** 文本消息气泡 */
export default function MessageItemText({
  message,
  displayName,
  time,
  isOut,
  menu,
  richHtml,
  onCopy,
  onOpenUrl,
  onSend,
  onToggleFavorite,
  onDelete,
}: MessageItemTextProps) {
  const t = useT()
  const [textHeight, setTextHeight] = useState(0)
  const [textExpanded, setTextExpanded] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => setTextExpanded(false), [message.id, message.text])

  useLayoutEffect(() => {
    if (message.kind !== 'text') return
    const el = contentRef.current
    if (!el) return
    const measure = () => setTextHeight(el.scrollHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [message.kind, message.text])

  const textOverflowing = textHeight > TEXT_CLAMP_HEIGHT + 2
  const textClamped = textOverflowing && !textExpanded
  const textClampStyle = !textOverflowing || textExpanded
    ? undefined
    : { maxHeight: TEXT_CLAMP_HEIGHT, overflow: 'hidden' as const }
  const moreButton = textOverflowing ? (
    <button
      type="button"
      className="msg-more-btn"
      onClick={() => setTextExpanded((expanded) => !expanded)}
    >
      {textExpanded ? t('chat.collapse') : t('chat.viewMore')}
    </button>
  ) : null
  const plainText =
    message.kind === 'text'
      ? isRichHtmlMessage(message.text)
        ? plainTextFromRichHtml(message.text as string)
        : (message.text ?? '')
      : ''
  const textLength = plainText.length
  const textFooterMeta =
    moreButton || textLength > 200 ? (
      <>
        {textLength > 200 && (
          <span className="msg-text-count">{t('chat.charCount', { count: textLength })}</span>
        )}
        {moreButton}
      </>
    ) : null

  const parts = parseLinkText(message.text ?? '')
  const renderedParts = parts.map((part, index) =>
    part.url ? (
      <a
        key={index}
        className="bubble-link"
        href={part.url}
        title={t('chat.openInBrowser')}
        onClick={(event) => {
          event.preventDefault()
          onOpenUrl(part.url as string)
        }}
      >
        {part.text}
      </a>
    ) : (
      <span key={index}>{part.text}</span>
    ),
  )

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className={`msg-row ${isOut ? 'out' : 'in'}${message.favorited ? ' favorited' : ''}`} data-message-ids={message.id}>
          <Avatar name={displayName} size={36} />
          <div className="msg-body">
            <div className="msg-meta">
              {isOut ? (
                <>
                  <span className="msg-time">{time} · </span>
                  {message.favorited && (
                    <>
                      <span className="msg-favorite" aria-label={t('chat.favorite')}>
                        <Star size={11} fill="currentColor" />
                      </span>
                      {' · '}
                    </>
                  )}
                  {message.favorited ? (
                    <>
                      <span className="msg-name-first">{displayName.slice(0, 1)}</span>
                      {displayName.slice(1)}
                    </>
                  ) : (
                    displayName
                  )}
                </>
              ) : (
                <>
                  {message.favorited ? (
                    <>
                      <span className="msg-name-first">{displayName.slice(0, 1)}</span>
                      {displayName.slice(1)}
                    </>
                  ) : (
                    displayName
                  )}
                  {message.favorited && (
                    <>
                      {' · '}
                      <span className="msg-favorite" aria-label={t('chat.favorite')}>
                        <Star size={11} fill="currentColor" />
                      </span>
                    </>
                  )}
                  <span className="msg-time"> · {time}</span>
                </>
              )}
              {isOut && message.status === 'pending' ? ` · ${t('chat.waitingForPeer')}` : ''}
            </div>
            <div className={`msg-hover-zone${isOut ? ' out' : ''}`}>
              {message.rich ? (
                <div
                  className="rich-text-card"
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest('a[href], button')) return
                    setPreviewOpen(true)
                  }}
                >
                  <div
                    ref={contentRef}
                    className={`rich-text-content${textClamped ? ' is-clamped' : ''}`}
                    style={textClampStyle}
                    onClick={(event) => {
                      const link = (event.target as HTMLElement).closest('a[href]')
                      if (!link) return
                      event.preventDefault()
                      onOpenUrl(link.getAttribute('href') ?? '')
                    }}
                    dangerouslySetInnerHTML={richHtml ? { __html: richHtml } : undefined}
                  >
                    {richHtml ? null : renderedParts}
                  </div>
                  <FileActions
                    actions={[
                      {
                        icon: Copy,
                        label: t('chat.copyText'),
                        tooltip: t('chat.copyText'),
                        iconSize: 15,
                        onClick: onCopy,
                      },
                      {
                        icon: Star,
                        iconProps: { fill: message.favorited ? 'currentColor' : 'none' },
                        label: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                        tooltip: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                        iconSize: 15,
                        className: message.favorited ? 'starred' : '',
                        onClick: () => onToggleFavorite(message.id),
                      },
                    ]}
                  />
                </div>
              ) : (
                <div
                  ref={contentRef}
                  className={`bubble text-bubble${textClamped ? ' is-clamped' : ''}`}
                  style={textClampStyle}
                  onDoubleClick={onCopy}
                >
                  {renderedParts}
                </div>
              )}
              {(textFooterMeta || (!message.rich && textLength > 100)) && (
                <div className="msg-text-footer">
                  {!message.rich && textLength > 100 && (
                    <IconActionBar
                      className="msg-text-actions"
                      actions={[
                        {
                          icon: Copy,
                          label: t('chat.copyText'),
                          tooltip: t('chat.copyText'),
                          onClick: onCopy,
                        },
                        {
                          icon: Send,
                          label: t('common.send'),
                          tooltip: t('common.send'),
                          onClick: () => onSend(message),
                        },
                        {
                          icon: Star,
                          iconProps: { fill: message.favorited ? 'currentColor' : 'none' },
                          label: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                          tooltip: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                          onClick: () => onToggleFavorite(message.id),
                          className: message.favorited ? 'starred' : undefined,
                        },
                        ...(isOut && !message.favorited
                          ? [
                              {
                                icon: Undo2,
                                label: t('chat.recall'),
                                tooltip: t('chat.recall'),
                                onClick: () => onDelete(message.id, message.peerId, true),
                              },
                            ]
                          : []),
                      ]}
                    />
                  )}
                  <span className="msg-text-footer-meta">{textFooterMeta}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      {menu}
      <NotePreview
        note={previewOpen ? message : null}
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        onCopy={onCopy}
        onSend={() => onSend(message)}
        onOpenUrl={onOpenUrl}
        onToggleFavorite={() => onToggleFavorite(message.id)}
      />
    </ContextMenu>
  )
}
