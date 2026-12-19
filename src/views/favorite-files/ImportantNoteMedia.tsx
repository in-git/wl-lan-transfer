import { useEffect, useState, type ReactNode } from 'react'
import { Play, Star, Trash2 } from 'lucide-react'
import FileActions from '../../components/file/FileActions'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { api } from '../../lib/api'
import { findVideoLinkUrl, formatVideoDuration } from '../../lib/linkPreview'
import { useT } from '../../i18n'
import type { LinkPreview, Note } from '../../types'

/** 便签视频预览缓存，同一条链接只请求一次 */
const previewCache = new Map<string, LinkPreview>()
/** 进行中的预览请求：StrictMode 会清理首个副作用，新挂载必须复用同一个 Promise 才能拿到结果 */
const pendingPreviews = new Map<string, Promise<LinkPreview | null>>()

function requestPreview(url: string): Promise<LinkPreview | null> {
  const pending = pendingPreviews.get(url)
  if (pending) return pending
  const request = api
    .fetchLinkPreview(url)
    .then((preview) => {
      if (preview) previewCache.set(url, preview)
      return preview
    })
    .finally(() => pendingPreviews.delete(url))
  pendingPreviews.set(url, request)
  return request
}

interface ImportantNoteMediaProps {
  note: Note
  text: string
  onDeleteNote: (note: Note) => void
  /** 尚未拿到预览或链接无效时展示的原便签内容 */
  children: ReactNode
}

/** 收藏便签中的 B 站 / 抖音链接：上下结构视频卡片 */
export default function ImportantNoteMedia({
  note,
  text,
  onDeleteNote,
  children,
}: ImportantNoteMediaProps) {
  const t = useT()
  const url = findVideoLinkUrl(text)
  const [preview, setPreview] = useState<LinkPreview | null>(() =>
    url ? (previewCache.get(url) ?? null) : null,
  )

  useEffect(() => {
    if (!url) {
      setPreview(null)
      return
    }
    const cached = previewCache.get(url)
    if (cached) {
      setPreview(cached)
      return
    }
    let alive = true
    void requestPreview(url)
      .then((result) => {
        if (alive && result) setPreview(result)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [url])

  if (!preview) return <>{children}</>

  const duration = formatVideoDuration(preview.duration)
  const actions =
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

  const open = () => {
    void api
      .openUrl(preview.url)
      .catch(() => window.open(preview.url, '_blank', 'noopener,noreferrer'))
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className="note-video-card"
          role="button"
          tabIndex={0}
          onClick={(event) => {
            event.stopPropagation()
            open()
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            event.stopPropagation()
            open()
          }}
        >
          <span className="note-video-cover">
            {preview.cover ? <img src={preview.cover} alt="" draggable={false} /> : <Play size={22} />}
          </span>
          <span className="note-video-title">{preview.title}</span>
          <span className="note-video-meta">
            {preview.site === 'bilibili' ? 'Bilibili' : t('ui.douyin')}
            {preview.author ? ` · ${preview.author}` : ''}
            {duration ? ` · ${duration}` : ''}
          </span>
          <span className="note-video-star" onClick={(event) => event.stopPropagation()}>
            <FileActions actions={actions} />
          </span>
        </div>
      </TooltipTrigger>
      {preview.title ? <TooltipContent>{preview.title}</TooltipContent> : null}
    </Tooltip>
  )
}
