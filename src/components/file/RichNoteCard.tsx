import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { FileText } from 'lucide-react'
import NotePreview from './NotePreview'
import {
  plainTextFromRichHtml,
  richMarkupForClipboard,
  sanitizeRichHtml,
} from '../../lib/richHtml'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

/** 已读取的富文本 HTML，按文件路径缓存，避免重新挂载时重复请求 */
const htmlCache = new Map<string, string>()

interface RichNoteCardProps {
  message: ChatMessage
  missing: boolean
  meta: ReactNode
  statusClassName?: string
  actions?: ReactNode
  children?: ReactNode
  draggable?: boolean
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void
  onOpen: (path: string) => void
  onOpenUrl: (url: string) => void
  onDownload: (path: string) => void
  onSend: (message: ChatMessage) => void
  onToggleFavorite: (id: string) => void
}

export default function RichNoteCard({
  message,
  missing,
  meta,
  statusClassName,
  actions,
  children,
  draggable,
  onDragStart,
  onOpen,
  onOpenUrl,
  onDownload,
  onSend,
  onToggleFavorite,
}: RichNoteCardProps) {
  const t = useT()
  const path = message.filePath
  const [html, setHtml] = useState(() => (path ? htmlCache.get(path) ?? '' : ''))
  const [failed, setFailed] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  /** 卡片进入视口附近才读取 HTML，避免一次性发起大量文件请求 */
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    setVisible(false)
    const element = rootRef.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setVisible(true)
        observer.disconnect()
      },
      { rootMargin: '300px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [path])

  useEffect(() => {
    if (!path || missing || !visible) return
    setFailed(false)
    const cached = htmlCache.get(path)
    if (cached !== undefined) {
      setHtml(cached)
      return
    }
    setHtml('')
    let cancelled = false
    fetch(convertFileSrc(path))
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status))
        return res.text()
      })
      .then((raw) => {
        if (cancelled) return
        const safe = sanitizeRichHtml(raw)
        htmlCache.set(path, safe)
        setHtml(safe)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [path, missing, visible])

  const title = useMemo(() => {
    if (!html) return ''
    const line = plainTextFromRichHtml(html)
      .split('\n')
      .map((item) => item.trim())
      .find(Boolean)
    return line ? line.slice(0, 80) : ''
  }, [html])

  const previewNote = useMemo<ChatMessage | null>(() => {
    if (!previewOpen || !html) return null
    return { ...message, text: richMarkupForClipboard(html), rich: true }
  }, [previewOpen, html, message])

  const copy = async () => {
    if (!html) return
    const value = plainTextFromRichHtml(html)
    if (!value) return
    if (typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([richMarkupForClipboard(html)], { type: 'text/html' }),
            'text/plain': new Blob([value], { type: 'text/plain' }),
          }),
        ])
        return
      } catch {
        /* 退回纯文本复制 */
      }
    }
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      const input = document.createElement('textarea')
      input.value = value
      input.style.position = 'fixed'
      input.style.opacity = '0'
      document.body.appendChild(input)
      input.select()
      document.execCommand('copy')
      input.remove()
    }
  }

  const openPreview = () => {
    if (!path || missing) return
    if (html) setPreviewOpen(true)
    else onOpen(path)
  }

  return (
    <>
      <div
        ref={rootRef}
        className="file-card rich-note-card"
        draggable={draggable}
        onDragStart={onDragStart}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('button, a, input, textarea')) return
          openPreview()
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            openPreview()
          }
        }}
      >
        <div className="rich-note-head">
          <div className="file-name" title={title || t('file.richNote')}>
            {title || t('file.richNote')}
          </div>
          <span className="rich-note-badge">{t('file.richNote')}</span>
        </div>

        {failed || missing || !path ? (
          <div className="rich-note-placeholder">
            <FileText size={16} />
            <span>{missing ? t('chat.fileExpired') : t('file.richNote')}</span>
          </div>
        ) : html ? (
          <div
            className="rich-note-preview"
            onClick={(event) => {
              const link = (event.target as HTMLElement).closest('a[href]')
              if (!link) return
              event.preventDefault()
              event.stopPropagation()
              onOpenUrl(link.getAttribute('href') ?? '')
            }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <div className="rich-note-skeleton" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        )}

        <div className="rich-note-foot">
          <div className={`file-sub${statusClassName ? ` ${statusClassName}` : ''}`}>{meta}</div>
          {actions}
        </div>

        {children}
      </div>

      <NotePreview
        note={previewNote}
        open={Boolean(previewNote)}
        onClose={() => setPreviewOpen(false)}
        onCopy={html ? () => void copy() : undefined}
        onDownload={path ? () => onDownload(path) : undefined}
        onSend={() => onSend(message)}
        onOpenExternal={path ? () => onOpen(path) : undefined}
        onOpenUrl={onOpenUrl}
        onToggleFavorite={() => onToggleFavorite(message.id)}
      />
    </>
  )
}
