import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Copy, Play, Send, Star, Undo2 } from 'lucide-react'
import Avatar from '../../components/Avatar'
import NotePreview from '../../components/file/NotePreview'
import FileActions from '../../components/file/FileActions'
import IconActionBar from '../../components/ui/icon-action-bar'
import CardBusyOverlay from '../../components/ui/card-busy-overlay'
import {
  ContextMenu,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { isVideoLinkUrl, parseLinkText } from '../../lib/linkPreview'
import { looksLikeMarkdown, markdownToHtml } from '../../lib/markdown'
import { isRichHtmlMessage, plainTextFromRichHtml } from '../../lib/richHtml'
import { copySvgImageToClipboard, extractSvgImage } from '../../lib/svgImage'
import ImageMessageCard from './ImageMessageCard'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import type { ChatMessage, LinkPreview } from '../../types'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'

/** 文本消息超过该高度时折叠，并显示「展开全文」 */
const TEXT_CLAMP_HEIGHT = 200
/** 富文本卡片拖拽宽度范围 */
const CARD_MIN_WIDTH = 240
/** 拖拽宽度上限占消息行宽度的比例 */
const CARD_MAX_RATIO = 0.7
/** 视频链接预览缓存，避免同一条链接重复请求 */
const linkPreviewCache = new Map<string, LinkPreview>()
/** 进行中的预览请求：StrictMode/多条消息命中同一链接时只发一次 */
const linkPreviewRequests = new Map<string, Promise<LinkPreview | null>>()

function requestLinkPreview(url: string): Promise<LinkPreview | null> {
  const pending = linkPreviewRequests.get(url)
  if (pending) return pending
  const request = api
    .fetchLinkPreview(url)
    .then((preview) => {
      if (preview) linkPreviewCache.set(url, preview)
      return preview
    })
    .finally(() => linkPreviewRequests.delete(url))
  linkPreviewRequests.set(url, request)
  return request
}

const formatDuration = (seconds?: number | null): string => {
  if (!seconds || seconds <= 0) return ''
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`
}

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
  /** 正在删除 / 撤回：卡片显示全卡 loading */
  deleting?: boolean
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
  deleting = false,
}: MessageItemTextProps) {
  const t = useT()
  const [textHeight, setTextHeight] = useState(0)
  const [textExpanded, setTextExpanded] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [linkPreview, setLinkPreview] = useState<LinkPreview | null>(null)
  const [linkLoading, setLinkLoading] = useState(false)
  const [svgFailed, setSvgFailed] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  const [contentWidth, setContentWidth] = useState<number | null>(null)
  const [resizing, setResizing] = useState(false)
  const resizeState = useRef<{ startX: number; startWidth: number; grow: number; maxWidth: number } | null>(null)

  useEffect(() => {
    setTextExpanded(false)
    setSvgFailed(false)
  }, [message.id, message.text])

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

  const svgImage = useMemo(
    () =>
      !svgFailed && message.kind === 'text' && !message.rich
        ? extractSvgImage(message.text)
        : null,
    [message.kind, message.rich, message.text, svgFailed],
  )
  const textOverflowing = !svgImage && textHeight > TEXT_CLAMP_HEIGHT + 2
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
  const showTextActions = !svgImage && !message.rich && textLength > 100
  const textFooterMeta =
    moreButton || (!svgImage && textLength > 200) ? (
      <>
        {!svgImage && textLength > 200 && (
          <span className="msg-text-count">{t('chat.charCount', { count: textLength })}</span>
        )}
        {moreButton}
      </>
    ) : null

  const parts = parseLinkText(message.text ?? '')
  const markdownHtml = useMemo(
    () =>
      !svgImage && message.kind === 'text' && !message.rich && looksLikeMarkdown(message.text)
        ? markdownToHtml(message.text ?? '')
        : '',
    [message.kind, message.rich, message.text, svgImage],
  )
  const videoUrl =
    message.kind === 'text' && !message.rich && !svgImage && !markdownHtml
      ? (parts.find((part) => part.url && isVideoLinkUrl(part.url))?.url ?? null)
      : null

  // 命中 B 站 / 抖音链接时拉取封面与标题；加载中先用 SVG 动画占位卡片，失败则回退为原始链接气泡
  useEffect(() => {
    const cached = videoUrl ? linkPreviewCache.get(videoUrl) : undefined
    setLinkPreview(cached ?? null)
    if (!videoUrl || cached) {
      setLinkLoading(false)
      return
    }
    setLinkLoading(true)
    let alive = true
    requestLinkPreview(videoUrl)
      .then((preview) => {
        if (alive && preview) setLinkPreview(preview)
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLinkLoading(false)
      })
    return () => {
      alive = false
    }
  }, [videoUrl])

  const visibleParts =
    linkPreview && videoUrl ? parts.filter((part) => part.url !== videoUrl) : parts

  const openLink = (event: ReactMouseEvent<HTMLDivElement>) => {
    const link = (event.target as HTMLElement).closest('a[href]')
    if (!link) return
    event.preventDefault()
    onOpenUrl(link.getAttribute('href') ?? '')
  }

  const startCardResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const host = event.currentTarget.parentElement
    if (!host) return
    event.preventDefault()
    event.stopPropagation()
    const row = host.closest('.msg-row')
    const rowWidth = row ? row.clientWidth : 0
    resizeState.current = {
      startX: event.clientX,
      startWidth: host.getBoundingClientRect().width,
      grow: isOut ? -1 : 1,
      maxWidth: Math.max(CARD_MIN_WIDTH, Math.round(rowWidth * CARD_MAX_RATIO)),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setResizing(true)
  }

  const moveCardResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = resizeState.current
    if (!state) return
    const delta = (event.clientX - state.startX) * state.grow
    const width = Math.round(state.startWidth + delta)
    setContentWidth(Math.min(Math.max(width, CARD_MIN_WIDTH), state.maxWidth))
  }

  const endCardResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeState.current) return
    resizeState.current = null
    setResizing(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }
  const renderedParts = visibleParts.map((part, index) =>
    part.url ? (
      <a
        key={index}
        className={`bubble-link underline underline-offset-2 cursor-pointer ${isOut ? 'text-white' : 'text-primary'}`}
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
        <div className={`msg-row flex items-start gap-2 mb-4 animate-[spring-in_320ms_var(--spring)_both] ${isOut ? 'out flex-row-reverse' : 'in'}${message.favorited ? ' favorited' : ''}`} data-message-ids={message.id}>
          <Avatar name={displayName} size={36} />
          <div className={`msg-body relative flex min-w-0 max-w-[min(560px,78%)] flex-col ${isOut ? 'items-end' : 'items-start'}${message.rich || textOverflowing ? ' is-resizable' : ''}`}>
            <div className={`msg-meta mx-1 mt-0 mb-1 text-[12px] text-muted-foreground${isOut ? ' text-right' : ''}`}>
              {isOut ? (
                <>
                  <span className="msg-time">{time} · </span>
                  {message.favorited && (
                    <>
                      <span className="msg-favorite inline-flex items-center [vertical-align:-2px] text-favorite" aria-label={t('chat.favorite')}>
                        <Star size={11} fill="currentColor" />
                      </span>
                      {' · '}
                    </>
                  )}
                  {message.favorited ? (
                    <>
                      <span className="msg-name-first font-semibold text-favorite">{displayName.slice(0, 1)}</span>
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
                      <span className="msg-name-first font-semibold text-favorite">{displayName.slice(0, 1)}</span>
                      {displayName.slice(1)}
                    </>
                  ) : (
                    displayName
                  )}
                  {message.favorited && (
                    <>
                      {' · '}
                      <span className="msg-favorite inline-flex items-center [vertical-align:-2px] text-favorite" aria-label={t('chat.favorite')}>
                        <Star size={11} fill="currentColor" />
                      </span>
                    </>
                  )}
                  <span className="msg-time"> · {time}</span>
                </>
              )}
              {isOut && message.status === 'pending' && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="msg-pending ml-1 inline-flex items-center [vertical-align:-2px] text-destructive" aria-label={t('chat.peerNotOnline')}>
                      <AlertCircle size={12} />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{t('chat.peerNotOnline')}</TooltipContent>
                </Tooltip>
              )}
            </div>
            <div className={`msg-hover-zone${isOut ? ' out' : ''}`}>
              {message.rich ? (
                <div
                  className={`rich-text-card relative flex max-h-[var(--messages-wrap-height,70vh)] w-[340px] max-w-full flex-col gap-2 rounded-[12px] border border-separator bg-file-item p-3${resizing ? ' is-resizing' : ''}`}
                  style={contentWidth ? { width: contentWidth } : undefined}
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest('a[href], button, .rich-text-resize-handle')) return
                    setPreviewOpen(true)
                  }}
                >
                  <div
                    className={`rich-text-resize-handle absolute inset-y-0 z-4 flex w-4 touch-none items-center justify-center cursor-col-resize ${isOut ? 'is-left -left-2' : 'is-right -right-2'}`}
                    role="separator"
                    aria-orientation="vertical"
                    onPointerDown={startCardResize}
                    onPointerMove={moveCardResize}
                    onPointerUp={endCardResize}
                    onPointerCancel={endCardResize}
                  >
                    <span className="block h-9 w-1 rounded-full bg-label-3 opacity-0 transition-[width,height,opacity,background-color] duration-[160ms] ease-spring" />
                  </div>
                  <div
                    ref={contentRef}
                    className={`rich-text-content relative text-[14px] leading-[1.65] whitespace-normal break-all text-foreground [overflow-wrap:anywhere] min-h-0 overflow-y-auto${textClamped ? ' is-clamped' : ''}`}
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
              ) : svgImage ? (
                <ImageMessageCard
                  message={message}
                  src={svgImage.src}
                  onCopySource={() => copySvgImageToClipboard(svgImage)}
                  onToggleFavorite={onToggleFavorite}
                  onDelete={onDelete}
                  onLoadFailed={() => setSvgFailed(true)}
                />
              ) : markdownHtml ? (
                <div
                  className={`bubble text-bubble markdown-body relative rounded-[12px] border px-3 py-2 text-[14px] leading-[1.6] break-all [overflow-wrap:anywhere] whitespace-normal ${isOut ? 'bg-bubble-out text-white border-transparent' : 'bg-card border-separator'}${textClamped ? ' is-clamped' : ''}${resizing ? ' is-resizing' : ''}`}
                  style={contentWidth ? { width: contentWidth } : undefined}
                  onDoubleClick={onCopy}
                  onClick={openLink}
                >
                  {(textOverflowing || resizing) && (
                    <div
                      className={`rich-text-resize-handle absolute inset-y-0 z-4 flex w-4 touch-none items-center justify-center cursor-col-resize ${isOut ? 'is-left -left-2' : 'is-right -right-2'}`}
                      role="separator"
                      aria-orientation="vertical"
                      onPointerDown={startCardResize}
                      onPointerMove={moveCardResize}
                      onPointerUp={endCardResize}
                      onPointerCancel={endCardResize}
                    >
                      <span className="block h-9 w-1 rounded-full bg-label-3 opacity-0 transition-[width,height,opacity,background-color] duration-[160ms] ease-spring" />
                    </div>
                  )}
                  <div
                    ref={contentRef}
                    className="bubble-rich-inner"
                    style={textClampStyle}
                    dangerouslySetInnerHTML={{ __html: markdownHtml }}
                  />
                </div>
              ) : videoUrl && linkLoading ? (
                <div className="link-card link-video-card is-loading" aria-busy="true">
                  <span className="link-thumb">
                    <svg
                      className="link-loading-spinner"
                      viewBox="0 0 24 24"
                      width="22"
                      height="22"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="9" opacity="0.25" />
                      <path d="M21 12a9 9 0 0 0-9-9" />
                    </svg>
                  </span>
                  <span className="link-main">
                    <span className="link-skeleton-bar" />
                    <span className="link-skeleton-bar" />
                  </span>
                </div>
              ) : linkPreview ? null : (
                <div
                  className={`bubble text-bubble relative rounded-[12px] border px-3 py-2 text-[14px] leading-[1.6] break-all [overflow-wrap:anywhere] whitespace-pre-wrap ${isOut ? 'bg-bubble-out text-white border-transparent' : 'bg-card border-separator'}${textClamped ? ' is-clamped' : ''}${resizing ? ' is-resizing' : ''}`}
                  style={contentWidth ? { width: contentWidth } : undefined}
                  onDoubleClick={onCopy}
                >
                  {(textOverflowing || resizing) && (
                    <div
                      className={`rich-text-resize-handle absolute inset-y-0 z-4 flex w-4 touch-none items-center justify-center cursor-col-resize ${isOut ? 'is-left -left-2' : 'is-right -right-2'}`}
                      role="separator"
                      aria-orientation="vertical"
                      onPointerDown={startCardResize}
                      onPointerMove={moveCardResize}
                      onPointerUp={endCardResize}
                      onPointerCancel={endCardResize}
                    >
                      <span className="block h-9 w-1 rounded-full bg-label-3 opacity-0 transition-[width,height,opacity,background-color] duration-[160ms] ease-spring" />
                    </div>
                  )}
                  <div ref={contentRef} className="bubble-text-inner" style={textClampStyle}>
                    {renderedParts}
                  </div>
                </div>
              )}
              {linkPreview && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="link-card link-video-card"
                      onClick={() => onOpenUrl(linkPreview.url)}
                    >
                      <span className="link-thumb has-image">
                        {linkPreview.cover ? (
                          <img src={linkPreview.cover} alt="" draggable={false} />
                        ) : (
                          <Play size={20} />
                        )}
                      </span>
                      <span className="link-main">
                        <span className="link-site">
                          {linkPreview.site === 'bilibili' ? 'Bilibili' : t('ui.douyin')}
                        </span>
                        <span className="link-title">{linkPreview.title}</span>
                        {(linkPreview.author || formatDuration(linkPreview.duration)) && (
                          <span className="link-desc">
                            {linkPreview.author ?? ''}
                            {linkPreview.author && formatDuration(linkPreview.duration) ? ' · ' : ''}
                            {formatDuration(linkPreview.duration)}
                          </span>
                        )}
                      </span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{linkPreview.title}</TooltipContent>
                </Tooltip>
              )}
              {!linkPreview && (textFooterMeta || showTextActions) && (
                <div className="msg-text-footer">
                  {showTextActions && (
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
                  {textFooterMeta && (
                    <span className="msg-text-footer-meta">{textFooterMeta}</span>
                  )}
                </div>
              )}
              <CardBusyOverlay active={deleting} />
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      {!deleting && menu}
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
