import { useEffect, useRef, useState } from 'react'
import { Check, Search, Send } from 'lucide-react'
import FileTypeIcon from '../../components/file/FileTypeIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { useT } from '../../i18n'
import { formatSize, formatTime } from '../../lib/format'
import { isRichHtmlMessage, plainTextFromRichHtml } from '../../lib/richHtml'
import type { ChatMessage, Note } from '../../types'

interface ComposerFavoritesProps {
  /** files：收藏文件；messages：收藏消息（便签） */
  section: 'files' | 'messages'
  files: ChatMessage[]
  notes: Note[]
  /** 发送选中的文件路径 */
  onSendFiles: (paths: string[]) => void
  /** 发送选中的收藏消息 */
  onSendMessages: (messages: ChatMessage[]) => void
  onClose: () => void
}

/** 每页条数，触底后追加下一页 */
const PAGE_SIZE = 30

const notePreview = (note: Note) => {
  const text =
    note.title.trim() ||
    (isRichHtmlMessage(note.content) ? plainTextFromRichHtml(note.content) : note.content)
  return text
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) ?? ''
}

const noteAsMessage = (note: Note): ChatMessage => ({
  id: `note-${note.id}`,
  peerId: '',
  peerName: '',
  direction: 'out',
  kind: 'text',
  text: note.content,
  status: 'done',
  ts: note.createdAt,
  seq: 0,
  senderTs: note.createdAt,
  rich: isRichHtmlMessage(note.content),
})

/** 输入框工具栏的收藏文件 / 收藏消息弹层，支持搜索与多选发送 */
export default function ComposerFavorites({
  section,
  files,
  notes,
  onSendFiles,
  onSendMessages,
  onClose,
}: ComposerFavoritesProps) {
  const t = useT()
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const keyword = query.trim().toLowerCase()

  useEffect(() => {
    setQuery('')
    setSelected(new Set())
  }, [section])

  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
    listRef.current?.scrollTo({ top: 0 })
  }, [section, keyword])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (rootRef.current?.contains(target)) return
      // 触发按钮由工具栏自行切换，避免先关闭再重开
      if (target.closest('.composer-toolbar-right')) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const visibleFiles = keyword
    ? files.filter((file) => (file.fileName ?? '').toLowerCase().includes(keyword))
    : files
  const visibleNotes = keyword
    ? notes.filter((note) => {
        const text = `${note.title} ${notePreview(note)} ${note.sourceName ?? ''}`.toLowerCase()
        return text.includes(keyword)
      })
    : notes

  const activeItems = section === 'files' ? visibleFiles : visibleNotes
  const shownFiles = visibleFiles.slice(0, visibleCount)
  const shownNotes = visibleNotes.slice(0, visibleCount)

  const handleScroll = () => {
    const el = listRef.current
    if (!el) return
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 24) return
    setVisibleCount((count) => Math.min(count + PAGE_SIZE, activeItems.length))
  }

  const sendSelected = () => {
    if (!selected.size) return
    if (section === 'files') {
      const paths = files
        .filter((file) => selected.has(file.id) && file.filePath)
        .map((file) => file.filePath as string)
      if (!paths.length) return
      onSendFiles(paths)
    } else {
      const messages = notes.filter((note) => selected.has(note.id)).map(noteAsMessage)
      if (!messages.length) return
      onSendMessages(messages)
    }
    setSelected(new Set())
    onClose()
  }

  const renderCheck = (id: string) => (
    <span className={`composer-fav-check${selected.has(id) ? ' is-checked' : ''}`}>
      {selected.has(id) && <Check size={11} />}
    </span>
  )

  return (
    <div ref={rootRef} className="composer-fav-popover" role="dialog">
      <div className="composer-fav-head">
        {section === 'files' ? t('sidebar.favoriteFiles') : t('sidebar.favoriteMessages')}
      </div>
      <label className="composer-fav-search">
        <Search size={13} />
        <input
          value={query}
          placeholder={t('chat.search')}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div ref={listRef} className="composer-fav-list" role="list" onScroll={handleScroll}>
        {section === 'files' ? (
          visibleFiles.length === 0 ? (
            <div className="composer-fav-empty">{t('favorite.emptyFiles')}</div>
          ) : (
            shownFiles.map((file) => {
              const missing = !file.filePath
              return (
                <Tooltip key={file.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      role="listitem"
                      className={`composer-fav-item${selected.has(file.id) ? ' is-selected' : ''}`}
                      draggable={Boolean(file.filePath)}
                      onDragStart={(event) => {
                        if (!file.filePath) {
                          event.preventDefault()
                          return
                        }
                        event.dataTransfer.setData(
                          'application/x-lanlink-files',
                          JSON.stringify([file.filePath]),
                        )
                        event.dataTransfer.setData('text/plain', file.filePath)
                        event.dataTransfer.effectAllowed = 'copy'
                      }}
                      onClick={() => toggle(file.id)}
                    >
                      {renderCheck(file.id)}
                      <span className="composer-fav-icon">
                        <FileTypeIcon fileName={file.fileName ?? ''} size={20} />
                      </span>
                      <span className="composer-fav-main">
                        <span className="composer-fav-name">{file.fileName || t('favorite.file')}</span>
                        <span className="composer-fav-meta">
                          {formatSize(file.fileSize)}
                          <span> · {formatTime(file.ts)}</span>
                        </span>
                      </span>
                    </button>
                  </TooltipTrigger>
                  {missing && <TooltipContent>{t('favorite.fileMissing')}</TooltipContent>}
                </Tooltip>
              )
            })
          )
        ) : visibleNotes.length === 0 ? (
          <div className="composer-fav-empty">{t('favorite.empty')}</div>
        ) : (
          shownNotes.map((note) => (
            <button
              key={note.id}
              type="button"
              role="listitem"
              className={`composer-fav-item${selected.has(note.id) ? ' is-selected' : ''}`}
              onClick={() => toggle(note.id)}
            >
              {renderCheck(note.id)}
              <span className="composer-fav-main">
                <span className="composer-fav-name">{notePreview(note)}</span>
                <span className="composer-fav-meta">
                  {note.sourceName?.trim() || formatTime(note.createdAt)}
                </span>
              </span>
            </button>
          ))
        )}
      </div>
      <div className="composer-fav-footer">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="composer-fav-send"
              aria-label={t('common.send')}
              disabled={selected.size === 0}
              onClick={sendSelected}
            >
              <Send size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('common.send')}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}
