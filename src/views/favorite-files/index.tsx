import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Copy, Download, GripVertical, LayoutGrid, List, MessageSquare, PencilLine, Plus, Send, Star, Trash2 } from 'lucide-react'
import { MotionConfig, Reorder } from 'framer-motion'
import FileActions from '../../components/file/FileActions'
import FileFolderCard from '../../components/file/FileFolderCard'
import FileGridDialog from '../../components/file/FileGridDialog'
import FileTile from '../../components/file/FileTile'
import NotePreview from '../../components/file/NotePreview'
import { FavoriteFilesAnimation, FavoriteMessagesAnimation } from '../../components/animations'
import QrCodeModal from '../../components/QrCodeModal'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { useDevicePicker } from '../../components/DevicePicker'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import { fileKind, formatSize, formatTime } from '../../lib/format'
import { groupFilesByBatch } from '../../lib/conversations'
import { DEFAULT_NOTE_COLOR, NOTE_COLORS, type NoteColorId } from '../../lib/noteColors'
import { looksLikeMarkdown, markdownToHtml } from '../../lib/markdown'
import { findVideoLinkUrl } from '../../lib/linkPreview'
import {
  buildRichHtmlFile,
  isRichHtmlMessage,
  plainTextFromRichHtml,
  richMarkupForClipboard,
  sanitizeRichHtml,
} from '../../lib/richHtml'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import NoteEditorDialog from './NoteEditorDialog'
import ImportantNoteMedia from './ImportantNoteMedia'
import type { BatchFavorite, ChatMessage, Note } from '../../types'

interface FavoriteFilesViewProps {
  /** files：只显示收藏文件；messages：只显示收藏便签 */
  mode: 'files' | 'messages'
  files: ChatMessage[]
  /** 批次收藏：一批文件一条记录，直接按快照渲染 */
  batchFavorites?: BatchFavorite[]
  /** 全部收藏消息（含文本），用于回填补齐历史便签的来源设备名 */
  favoriteMessages?: ChatMessage[]
  notes: Note[]
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleFavorite: (id: string) => void
  /** 文件夹卡片整体取消收藏：一次处理同批全部文件 */
  onUnfavoriteFiles: (ids: string[]) => void
  /** 批次收藏整体取消：一次删除多条批次记录 */
  onUnfavoriteBatches?: (batchIds: string[]) => void
  onSendMessages: (peerId: string, messages: ChatMessage[]) => void
  onCreateNote: (title: string, content: string, color: string) => void
  onUpdateNote: (id: string, title: string, content: string, color: string) => void
  onDeleteNote: (note: Note) => void
  onChangeNoteColor: (id: string, color: string) => void
  onReorderNotes: (ids: string[]) => void
  onDownload?: (path: string) => void
  onNativeDrag?: (path: string, shiftKey: boolean) => void
  onFileOpening?: () => void
  onRetryFile?: (file: ChatMessage) => void
  onScanStatuses?: () => void
  /** 便签预览里链接的打开方式，走系统浏览器 */
  onOpenUrl?: (url: string) => void
}

const NOTE_IDS = new Set<string>(NOTE_COLORS.map((color) => color.id))

const FILE_VIEW_KEY = 'lanlink.favoriteFiles.view'

const noteColor = (note: Note): NoteColorId =>
  NOTE_IDS.has(note.color) ? (note.color as NoteColorId) : DEFAULT_NOTE_COLOR

const noteText = (note: Note) =>
  isRichHtmlMessage(note.content) ? plainTextFromRichHtml(note.content) : note.content

const firstLine = (value: string) =>
  value.split('\n').map((line) => line.trim()).find(Boolean) ?? ''

const noteAsMessage = (note: Note): ChatMessage => ({
  id: note.id,
  peerId: '',
  peerName: '',
  direction: 'in',
  kind: 'text',
  text: note.content,
  status: 'done',
  ts: note.createdAt,
  seq: 0,
  senderTs: note.createdAt,
  favorited: note.source === 'message',
  rich: isRichHtmlMessage(note.content),
})

/** 收藏文件网格按需渲染：卡片进入视口附近才真正挂载，避免一次性渲染大量预览 */
function LazyGridCell({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setActive(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setActive(true)
        observer.disconnect()
      },
      { rootMargin: '600px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={ref} className={`important-file-grid-cell${className ? ` ${className}` : ''}`}>
      {active ? children : null}
    </div>
  )
}

export default function FavoriteFilesView({
  mode,
  files,
  batchFavorites = [],
  favoriteMessages,
  notes,
  onOpen,
  onReveal,
  onToggleFavorite,
  onUnfavoriteFiles,
  onUnfavoriteBatches,
  onSendMessages,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onChangeNoteColor,
  onReorderNotes,
  onDownload,
  onNativeDrag,
  onFileOpening,
  onRetryFile,
  onScanStatuses,
  onOpenUrl,
}: FavoriteFilesViewProps) {
  const { pickDevice } = useDevicePicker()
  const t = useT()
  const [qrPath, setQrPath] = useState<string | null>(null)
  const [previewNote, setPreviewNote] = useState<Note | null>(null)
  const [fileGroupModalId, setFileGroupModalId] = useState<string | null>(null)
  const [colorMenuId, setColorMenuId] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorNote, setEditorNote] = useState<Note | null>(null)
  const [fileView, setFileView] = useState<'grid' | 'list'>(() =>
    localStorage.getItem(FILE_VIEW_KEY) === 'list' ? 'list' : 'grid',
  )
  const [colorFilter, setColorFilter] = useState<NoteColorId | 'all'>('all')
  const [clearOpen, setClearOpen] = useState(false)

  // 进入收藏页时的扫描由 App 的 ensureFavoritesLoaded 按 staleTransfers 条件触发，
  // 这里不再无条件扫描，避免每次打开都遍历全部历史。
  const changeFileView = (next: 'grid' | 'list') => {
    setFileView(next)
    localStorage.setItem(FILE_VIEW_KEY, next)
  }
  /** 拖拽排序过程中屏蔽卡片的点击预览 */
  const reorderDragging = useRef(false)
  const beginReorder = () => {
    reorderDragging.current = true
  }
  const endReorder = () => {
    window.setTimeout(() => {
      reorderDragging.current = false
    }, 0)
  }
  const fileMessages = files.filter((file) => file.kind !== 'text')
  /** 收藏页分组视图：批次收藏一条记录一组，旧数据仍按消息聚合 */
  const fileGroups: Array<{
    key: string
    files: ChatMessage[]
    batchId?: string
    total?: number
    totalSize?: number
  }> = [
    ...batchFavorites.map((record) => ({
      key: `batch:${record.batchId}`,
      batchId: record.batchId,
      total: record.total,
      totalSize: record.totalBytes,
      files: record.previewFiles.map(
        (file): ChatMessage => ({
          id: file.id,
          peerId: record.peerId,
          peerName: record.peerName,
          direction: record.direction,
          kind: 'file',
          fileName: file.fileName,
          fileSize: file.fileSize,
          filePath: file.filePath,
          status: file.status as ChatMessage['status'],
          ts: file.ts,
          seq: file.seq,
          senderTs: record.senderTs,
          favorited: true,
          batchId: record.batchId,
          batchName: record.batchName,
        }),
      ),
    })),
    ...groupFilesByBatch(fileMessages).map((group) => ({
      key: group[0].id,
      files: group,
      total: group.length,
    })),
  ]
  const fileCount =
    files.length + batchFavorites.reduce((sum, record) => sum + record.total, 0)
  /** 模态框只记住分组标识，文件列表实时跟随当前收藏状态更新 */
  const modalGroup = fileGroupModalId
    ? fileGroups.find((group) => group.key === fileGroupModalId)
    : undefined
  const modalFiles = modalGroup?.files ?? []
  const paths = [
    ...fileMessages.map((file) => file.filePath),
    ...batchFavorites.flatMap((record) => record.previewFiles.map((file) => file.filePath)),
  ].filter((path): path is string => Boolean(path))
  const missingFiles = useMissingFiles(paths)
  const imagePaths = fileGroups
    .flatMap((group) => group.files)
    .filter((file) => file.filePath && fileKind(file.fileName) === 'image')
    .map((file) => file.filePath as string)
  const openImage = (path: string) => {
    onFileOpening?.()
    void api.openImages(imagePaths, path)
  }
  const openFile = (file: ChatMessage) => {
    if (!file.filePath || missingFiles.has(file.filePath)) return
    if (fileKind(file.fileName) === 'image') openImage(file.filePath)
    else onOpen(file.filePath)
  }

  const colorLabel = (color: NoteColorId) => t(`favorite.color.${color}`)

  const visibleNotes = colorFilter === 'all' ? notes : notes.filter((note) => noteColor(note) === colorFilter)

  /** 筛选状态下的拖拽排序：将筛选结果合并回完整顺序，避免其余便签被丢弃 */
  const reorderVisibleNotes = (ids: string[]) => {
    if (colorFilter === 'all') {
      onReorderNotes(ids)
      return
    }
    const visibleIds = new Set(ids)
    let cursor = 0
    onReorderNotes(notes.map((note) => (visibleIds.has(note.id) ? ids[cursor++] : note.id)))
  }

  /** 一键删除的当前目标数量：文件含批次总数，便签取当前筛选结果 */
  const clearCount = mode === 'files' ? fileCount : visibleNotes.length

  const clearAll = () => {
    setClearOpen(false)
    if (mode === 'files') {
      if (fileMessages.length > 0) onUnfavoriteFiles(fileMessages.map((file) => file.id))
      if (batchFavorites.length > 0) {
        onUnfavoriteBatches?.(batchFavorites.map((record) => record.batchId))
      }
      return
    }
    visibleNotes.forEach((note) => onDeleteNote(note))
  }

  const copyText = async (value: string) => {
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

  const copyNote = async (note: Note) => {
    if (isRichHtmlMessage(note.content) && typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([richMarkupForClipboard(note.content)], {
              type: 'text/html',
            }),
            'text/plain': new Blob([noteText(note)], { type: 'text/plain' }),
          }),
        ])
        return
      } catch { /* 退回纯文本复制 */ }
    }
    const value = noteText(note)
    if (value) await copyText(value)
  }

  const saveNoteFile = async (note: Note) => {
    if (isRichHtmlMessage(note.content)) {
      return api.saveRichHtmlFile(buildRichHtmlFile(note.content))
    }
    return api.saveTextNote(noteText(note))
  }

  const openNote = async (note: Note) => {
    if (!noteText(note).trim()) return
    try {
      onOpen(await saveNoteFile(note))
    } catch { /* 保存失败时保持静默 */ }
  }

  const downloadNote = async (note: Note) => {
    if (!noteText(note).trim()) return
    try {
      onReveal(await saveNoteFile(note))
    } catch { /* 保存失败时保持静默 */ }
  }

  const sendNote = async (note: Note) => {
    const targetIds = await pickDevice({ title: t('favorite.sendNote') })
    if (!targetIds?.length) return
    const message: ChatMessage = {
      ...noteAsMessage(note),
      id: `note-${note.id}`,
      direction: 'out',
    }
    targetIds.forEach((targetId) => onSendMessages(targetId, [message]))
  }

  const shareFile = async (file: ChatMessage) => {
    const targetIds = await pickDevice({ title: t('favorite.shareFile') })
    targetIds?.forEach((targetId) => onSendMessages(targetId, [file]))
  }

  const renderNote = (note: Note) => {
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
        key={note.id}
        open={colorMenuId === note.id}
        onOpenChange={(open) => setColorMenuId(open ? note.id : null)}
      >
        <ContextMenuTrigger asChild>
          <Reorder.Item
            value={note.id}
            as="div"
            whileDrag={{ opacity: 0.45 }}
            className={`important-note note-color-${color}`}
            onDragStart={beginReorder}
            onDragEnd={endReorder}
          >
            {!isVideoNote && (
              <div className="important-note-head">
                <span className="important-note-grip" aria-hidden="true">
                  <GripVertical size={13} />
                </span>
                <span className="important-note-title" title={displayTitle}>
                  {displayTitle}
                </span>
                <span className="important-note-star" onClick={(event) => event.stopPropagation()}>
                  <FileActions
                    className={
                      note.source === 'message'
                        ? undefined
                        : 'file-actions file-actions-icons important-note-delete'
                    }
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
              </div>
            )}
            <div
              className="important-note-body"
              role="button"
              tabIndex={0}
              onClick={() => {
                if (!reorderDragging.current) setPreviewNote(note)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                setPreviewNote(note)
              }}
            >
              <ImportantNoteMedia note={note} text={text} onDeleteNote={onDeleteNote}>
                {rich ? (
                  <div
                    className="important-note-rich rich-text-content"
                    dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(note.content) }}
                  />
                ) : markdownHtml ? (
                  <div
                    className="important-note-rich rich-text-content markdown-body"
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
                      onClick: () => {
                        setEditorNote(note)
                        setEditorOpen(true)
                      },
                    },
                    {
                      icon: Copy,
                      label: t('favorite.copyNote'),
                      tooltip: '',
                      onClick: () => void copyNote(note),
                    },
                    {
                      icon: Download,
                      label: t('favorite.downloadNote'),
                      tooltip: t('favorite.downloadNoteHint'),
                      onClick: () => void downloadNote(note),
                    },
                    {
                      icon: Send,
                      label: t('favorite.sendNote'),
                      tooltip: t('favorite.sendNoteHint'),
                      onClick: () => void sendNote(note),
                    },
                  ]}
                />
              </div>
            </div>
            <span className="important-note-fold" aria-hidden="true" />
          </Reorder.Item>
        </ContextMenuTrigger>
        <ContextMenuContent className="note-color-menu">
          <div className="note-color-menu-title">{t('favorite.noteColor')}</div>
          <div className="note-color-menu-grid">
            {NOTE_COLORS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`note-color-swatch${item.id === color ? ' active' : ''}`}
                style={{ background: item.swatch }}
                title={colorLabel(item.id)}
                aria-label={colorLabel(item.id)}
                onClick={() => {
                  onChangeNoteColor(note.id, item.id)
                  setColorMenuId(null)
                }}
              />
            ))}
          </div>
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  const count = mode === 'files' ? fileCount : notes.length
  const previewText = previewNote ? noteText(previewNote) : ''

  const renderFile = (
    file: ChatMessage,
    variant: 'card' | 'list' = fileView === 'grid' ? 'card' : 'list',
    showFavorite = true,
  ) => {
    const path = file.filePath
    const missing = !path || missingFiles.has(path)
    return (
      <FileTile
        file={file}
        missing={missing}
        favorited={file.favorited}
        variant={variant}
        meta={
          <>
            {formatTime(file.senderTs || file.ts)} · {file.peerName}
            {missing ? ` · ${t('favorite.fileMissing')}` : ''}
          </>
        }
        onOpen={onOpen}
        onOpenImage={openImage}
        onDownload={!missing ? onDownload : undefined}
        onShare={path && !missing ? () => void shareFile(file) : undefined}
        onShowQr={path && !missing ? () => setQrPath(path) : undefined}
        onNativeDrag={onNativeDrag ? (target) => onNativeDrag(target, false) : undefined}
        onToggleFavorite={showFavorite ? () => onToggleFavorite(file.id) : undefined}
        onRetry={
          file.status === 'failed' && onRetryFile ? () => onRetryFile(file) : undefined
        }
      />
    )
  }

  return (
    <section className="important-panel">
      <header className="important-header">
        <div className="important-title">
          {mode === 'files' ? (
            <Star size={18} fill="currentColor" />
          ) : (
            <MessageSquare size={18} fill="currentColor" />
          )}
          <span>{mode === 'files' ? t('sidebar.favoriteFiles') : t('favorite.title')}</span>
          <em>({count})</em>
        </div>
        <div className="important-header-actions">
          {mode === 'messages' ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="important-add-btn"
                  aria-label={t('favorite.add')}
                  onClick={() => {
                    setEditorNote(null)
                    setEditorOpen(true)
                  }}
                >
                  <Plus size={17} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('favorite.add')}</TooltipContent>
            </Tooltip>
          ) : (
            <div className="important-view-toggle" role="group" aria-label={t('remote.viewMode')}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className={fileView === 'grid' ? 'active' : ''}
                    aria-label={t('remote.gridView')}
                    onClick={() => changeFileView('grid')}
                  >
                    <LayoutGrid size={17} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('remote.gridView')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className={fileView === 'list' ? 'active' : ''}
                    aria-label={t('remote.listView')}
                    onClick={() => changeFileView('list')}
                  >
                    <List size={17} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('remote.listView')}</TooltipContent>
              </Tooltip>
            </div>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="important-clear-btn"
                aria-label={t('favorite.clear')}
                disabled={clearCount === 0}
                onClick={() => setClearOpen(true)}
              >
                <Trash2 size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('favorite.clear')}</TooltipContent>
          </Tooltip>
        </div>
      </header>

      {mode === 'messages' && notes.length > 0 ? (
        <div className="important-color-filter" role="group">
          <button
            type="button"
            className={colorFilter === 'all' ? 'active' : ''}
            onClick={() => setColorFilter('all')}
          >
            {t('favorite.filterAll')}
          </button>
          {NOTE_COLORS.map((color) => (
            <button
              key={color.id}
              type="button"
              className={colorFilter === color.id ? 'active' : ''}
              title={colorLabel(color.id)}
              aria-label={colorLabel(color.id)}
              onClick={() => setColorFilter(color.id)}
            >
              <span
                className="important-color-dot"
                style={{ background: color.swatch }}
              />
            </button>
          ))}
        </div>
      ) : null}

      <div className="important-list">
        {mode === 'messages' ? (
          visibleNotes.length === 0 ? (
            <div className="important-empty">
              <FavoriteMessagesAnimation />
            </div>
          ) : (
            <MotionConfig reducedMotion="always">
              <Reorder.Group
                as="div"
                axis="xy"
                layoutScroll
                className="important-notes"
                values={visibleNotes.map((note) => note.id)}
                onReorder={reorderVisibleNotes}
              >
                {visibleNotes.map((note) => renderNote(note))}
              </Reorder.Group>
            </MotionConfig>
          )
        ) : fileGroups.length === 0 ? (
          <div className="important-empty">
            <FavoriteFilesAnimation />
          </div>
        ) : (
          <section className="important-section">
            {fileView === 'grid' ? (
              <div className="important-file-grid">
                {fileGroups.map((group) =>
                  group.batchId || group.files.length > 1 ? (
                    <LazyGridCell key={group.key} className="is-folder">
                      <FileFolderCard
                        files={group.files}
                        total={group.total}
                        totalSize={group.totalSize}
                        missingFiles={missingFiles}
                        onOpenFile={openFile}
                        onUnfavorite={() =>
                          group.batchId
                            ? onUnfavoriteBatches?.([group.batchId])
                            : onUnfavoriteFiles(group.files.map((file) => file.id))
                        }
                        onShowAll={() => {
                          onScanStatuses?.()
                          setFileGroupModalId(group.key)
                        }}
                      />
                    </LazyGridCell>
                  ) : (
                    <LazyGridCell key={group.key}>{renderFile(group.files[0])}</LazyGridCell>
                  ),
                )}
              </div>
            ) : (
              <div className="important-file-list">
                {fileGroups.map((group) =>
                  group.batchId || group.files.length > 1 ? (
                    <div key={group.key}>
                      <FileFolderCard
                        variant="list"
                        files={group.files}
                        total={group.total}
                        totalSize={group.totalSize}
                        missingFiles={missingFiles}
                        onOpenFile={openFile}
                        onUnfavorite={() =>
                          group.batchId
                            ? onUnfavoriteBatches?.([group.batchId])
                            : onUnfavoriteFiles(group.files.map((file) => file.id))
                        }
                        onShowAll={() => {
                          onScanStatuses?.()
                          setFileGroupModalId(group.key)
                        }}
                      />
                    </div>
                  ) : (
                    <div key={group.key}>{renderFile(group.files[0])}</div>
                  ),
                )}
              </div>
            )}
          </section>
        )}
      </div>

      <FileGridDialog
        open={Boolean(modalGroup)}
        onOpenChange={(open) => {
          if (!open) setFileGroupModalId(null)
        }}
        batchId={modalGroup?.batchId ?? ''}
        initialFiles={modalFiles}
        total={modalGroup?.total ?? modalFiles.length}
        title={t('chat.filesWithSize', {
          count: modalGroup?.total ?? modalFiles.length,
          size: formatSize(
            modalGroup?.totalSize ??
              modalFiles.reduce((sum, file) => sum + (file.fileSize ?? 0), 0),
          ),
        })}
        description={
          modalFiles[0]
            ? `${formatTime(modalFiles[0].senderTs || modalFiles[0].ts)} · ${modalFiles[0].peerName}`
            : undefined
        }
      >
        {(visibleFiles) =>
          visibleFiles.map((file) => (
            <div key={file.id}>{renderFile(file, 'card', false)}</div>
          ))
        }
      </FileGridDialog>

      <QrCodeModal
        open={Boolean(qrPath)}
        path={qrPath}
        title={fileMessages.find((file) => file.filePath === qrPath)?.fileName ?? t('favorite.file')}
        onClose={() => setQrPath(null)}
      />

      <NotePreview
        note={previewNote ? noteAsMessage(previewNote) : null}
        open={Boolean(previewNote)}
        title={
          previewNote
            ? previewNote.title.trim() || firstLine(previewText)
            : undefined
        }
        subtitle={previewNote ? formatTime(previewNote.createdAt) : undefined}
        onClose={() => setPreviewNote(null)}
        onEdit={
          previewNote
            ? () => {
                setEditorNote(previewNote)
                setEditorOpen(true)
                setPreviewNote(null)
              }
            : undefined
        }
        onCopy={previewNote ? () => void copyNote(previewNote) : undefined}
        onDownload={previewNote ? () => void downloadNote(previewNote) : undefined}
        onSend={previewNote ? () => void sendNote(previewNote) : undefined}
        onOpenExternal={previewNote ? () => void openNote(previewNote) : undefined}
        onOpenUrl={onOpenUrl}
        onToggleFavorite={
          previewNote && previewNote.source === 'message'
            ? () => {
                onDeleteNote(previewNote)
                setPreviewNote(null)
              }
            : undefined
        }
      />

      <NoteEditorDialog
        open={editorOpen}
        note={editorNote}
        onClose={() => {
          setEditorOpen(false)
          setEditorNote(null)
        }}
        onSave={(title, content, color) => {
          if (editorNote) onUpdateNote(editorNote.id, title, content, color)
          else onCreateNote(title, content, color)
        }}
      />

      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {mode === 'files'
                ? t('favorite.clearFilesConfirmTitle')
                : t('favorite.clearNotesConfirmTitle')}
            </AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogDescription>
            {mode === 'files'
              ? t('favorite.clearFilesConfirmDesc', { count: clearCount })
              : t('favorite.clearNotesConfirmDesc', { count: clearCount })}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="modal-danger-btn"
              onClick={clearAll}
            >
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
