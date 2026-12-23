import { useRef, useState } from 'react'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, LayoutGrid, List, MessageSquare, Plus, Star, Trash2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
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
import { useDevicePicker } from '../../components/DevicePicker'
import NotePreview from '../../components/file/NotePreview'
import QrCodeModal from '../../components/QrCodeModal'
import { fileKind, formatTime } from '../../lib/format'
import { buildRichHtmlFile, isRichHtmlMessage, richMarkupForClipboard } from '../../lib/richHtml'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import NoteEditorDialog from './NoteEditorDialog'
import { FILE_VIEW_KEY, NOTES_SORT_KEY, firstLine, noteAsMessage, noteText } from './helpers'
import FavoriteFileGroupsView from './FavoriteFileGroupsView'
import FavoriteFileTile from './FavoriteFileTile'
import FavoriteNotesView from './FavoriteNotesView'
import { getFavoriteFilesView } from './view'
import type { FavoriteColorFilter, FavoriteFilesViewProps } from './types'
import type { ChatMessage, Note } from '../../types'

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
  const [notesSort, setNotesSort] = useState<'desc' | 'asc'>(() =>
    localStorage.getItem(NOTES_SORT_KEY) === 'asc' ? 'asc' : 'desc',
  )
  const toggleNotesSort = () => {
    const next = notesSort === 'desc' ? 'asc' : 'desc'
    setNotesSort(next)
    localStorage.setItem(NOTES_SORT_KEY, next)
  }
  const [colorFilter, setColorFilter] = useState<FavoriteColorFilter>('all')
  const [clearOpen, setClearOpen] = useState(false)

  // 进入收藏页时的扫描由 App 的 ensureFavoritesLoaded 按 staleTransfers 条件触发，
  // 这里不再无条件扫描，避免每次打开都遍历全部历史。
  const changeFileView = (next: 'grid' | 'list') => {
    setFileView(next)
    localStorage.setItem(FILE_VIEW_KEY, next)
  }
  /** 拖拽排序过程中屏蔽卡片的点击预览 */
  const reorderDragging = useRef(false)
  const beginReorder = () => { reorderDragging.current = true }
  const endReorder = () => {
    window.setTimeout(() => { reorderDragging.current = false }, 0)
  }

  const { fileMessages, fileGroups, paths, imagePaths, visibleNotes: filteredNotes, count, clearCount } =
    getFavoriteFilesView({ files, batchFavorites, notes, mode, colorFilter })
  /** 默认倒序：内层按创建顺序追加，反转后新便签排在最前 */
  const visibleNotes = notesSort === 'desc' ? [...filteredNotes].reverse() : filteredNotes
  const missingFiles = useMissingFiles(paths)
  /** 模态框只记住分组标识，文件列表实时跟随当前收藏状态更新 */
  const modalGroup = fileGroupModalId
    ? fileGroups.find((group) => group.key === fileGroupModalId)
    : undefined
  const modalFiles = modalGroup?.files ?? []

  const openImage = (path: string) => {
    onFileOpening?.()
    void api.openImages(imagePaths, path)
  }
  const openFile = (file: ChatMessage) => {
    if (!file.filePath || missingFiles.has(file.filePath)) return
    if (fileKind(file.fileName) === 'image') openImage(file.filePath)
    else onOpen(file.filePath)
  }

  /** 筛选状态下的拖拽排序：将筛选结果合并回完整顺序，避免其余便签被丢弃 */
  const reorderVisibleNotes = (ids: string[]) => {
    const ordered = notesSort === 'desc' ? [...ids].reverse() : ids
    if (colorFilter === 'all') {
      onReorderNotes(ordered)
      return
    }
    const visibleIds = new Set(ordered)
    let cursor = 0
    onReorderNotes(notes.map((note) => (visibleIds.has(note.id) ? ordered[cursor++] : note.id)))
  }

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
            'text/html': new Blob([richMarkupForClipboard(note.content)], { type: 'text/html' }),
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
    if (!isRichHtmlMessage(note.content)) return api.saveTextNote(noteText(note))
    const source = note.sourceMessageId
      ? favoriteMessages?.find((message) => message.id === note.sourceMessageId)
      : undefined
    return api.saveRichHtmlFile(
      buildRichHtmlFile(note.content),
      source?.peerId,
      source?.peerName,
    )
  }

  const openNote = async (note: Note) => {
    if (!noteText(note).trim()) return
    try { onOpen(await saveNoteFile(note)) } catch { /* 保存失败时保持静默 */ }
  }

  const downloadNote = async (note: Note) => {
    if (!noteText(note).trim()) return
    try { onReveal(await saveNoteFile(note)) } catch { /* 保存失败时保持静默 */ }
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

  const renderFile = (file: ChatMessage, variant?: 'card' | 'list', showFavorite = true) => (
    <FavoriteFileTile
      file={file}
      fileView={fileView}
      variant={variant}
      showFavorite={showFavorite}
      missingFiles={missingFiles}
      onOpen={onOpen}
      onOpenImage={openImage}
      onDownload={onDownload}
      onShare={shareFile}
      onShowQr={setQrPath}
      onNativeDrag={onNativeDrag}
      onToggleFavorite={onToggleFavorite}
      onRetryFile={onRetryFile}
    />
  )

  const previewText = previewNote ? noteText(previewNote) : ''

  return (
    <section className="important-panel">
      <header className="important-header">
        <div className="important-title">
          {mode === 'files' ? <Star size={18} fill="currentColor" /> : <MessageSquare size={18} fill="currentColor" />}
          <span>{mode === 'files' ? t('sidebar.favoriteFiles') : t('favorite.title')}</span>
          <em>({count})</em>
        </div>
        <div className="important-header-actions">
          {mode === 'messages' && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" className="important-sort-btn"
                  aria-label={notesSort === 'desc' ? t('favorite.sortAsc') : t('favorite.sortDesc')}
                  onClick={toggleNotesSort}>
                  {notesSort === 'desc' ? <ArrowDownWideNarrow size={17} /> : <ArrowUpNarrowWide size={17} />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {notesSort === 'desc' ? t('favorite.sortAsc') : t('favorite.sortDesc')}
              </TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="important-add-btn" aria-label={t('favorite.newNote')}
                onClick={() => { setEditorNote(null); setEditorOpen(true) }}>
                <Plus size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('favorite.newNote')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="important-clear-btn" aria-label={t('favorite.clear')}
                disabled={clearCount === 0} onClick={() => setClearOpen(true)}>
                <Trash2 size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('favorite.clear')}</TooltipContent>
          </Tooltip>
          {mode === 'files' && (
            <div className="important-view-toggle" role="group" aria-label={t('remote.viewMode')}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className={fileView === 'grid' ? 'active' : ''}
                    aria-label={t('remote.gridView')} onClick={() => changeFileView('grid')}>
                    <LayoutGrid size={17} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('remote.gridView')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button type="button" className={fileView === 'list' ? 'active' : ''}
                    aria-label={t('remote.listView')} onClick={() => changeFileView('list')}>
                    <List size={17} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('remote.listView')}</TooltipContent>
              </Tooltip>
            </div>
          )}
        </div>
      </header>

      {mode === 'messages' ? (
        <FavoriteNotesView
          notes={visibleNotes} hasAnyNotes={notes.length > 0}
          colorFilter={colorFilter} onColorFilterChange={setColorFilter}
          favoriteMessages={favoriteMessages}
          colorMenuId={colorMenuId} onColorMenuChange={setColorMenuId}
          reorderDragging={reorderDragging} onReorderStart={beginReorder} onReorderEnd={endReorder}
          onReorder={reorderVisibleNotes} onPreview={setPreviewNote}
          onEdit={(note) => { setEditorNote(note); setEditorOpen(true) }}
          onCopy={(note) => void copyNote(note)}
          onDownload={(note) => void downloadNote(note)}
          onSend={(note) => void sendNote(note)}
          onDeleteNote={onDeleteNote} onChangeNoteColor={onChangeNoteColor}
        />
      ) : (
        <FavoriteFileGroupsView
          fileGroups={fileGroups} fileView={fileView} missingFiles={missingFiles}
          modalGroup={modalGroup} modalFiles={modalFiles} onOpenFile={openFile}
          onShowGroup={(key) => { onScanStatuses?.(); setFileGroupModalId(key) }}
          onCloseModal={() => setFileGroupModalId(null)}
          onUnfavoriteFiles={onUnfavoriteFiles} onUnfavoriteBatches={onUnfavoriteBatches}
          renderFile={renderFile}
        />
      )}

      <QrCodeModal open={Boolean(qrPath)} path={qrPath}
        title={fileMessages.find((file) => file.filePath === qrPath)?.fileName ?? t('favorite.file')}
        onClose={() => setQrPath(null)} />

      <NotePreview
        note={previewNote ? noteAsMessage(previewNote) : null}
        open={Boolean(previewNote)}
        title={previewNote ? previewNote.title.trim() || firstLine(previewText) : undefined}
        subtitle={previewNote ? formatTime(previewNote.createdAt) : undefined}
        onClose={() => setPreviewNote(null)}
        onEdit={previewNote ? () => {
          setEditorNote(previewNote)
          setEditorOpen(true)
          setPreviewNote(null)
        } : undefined}
        onCopy={previewNote ? () => void copyNote(previewNote) : undefined}
        onDownload={previewNote ? () => void downloadNote(previewNote) : undefined}
        onSend={previewNote ? () => void sendNote(previewNote) : undefined}
        onOpenExternal={previewNote ? () => void openNote(previewNote) : undefined}
        onOpenUrl={onOpenUrl}
        onToggleFavorite={previewNote && previewNote.source === 'message' ? () => {
          onDeleteNote(previewNote)
          setPreviewNote(null)
        } : undefined}
      />

      <NoteEditorDialog open={editorOpen} note={editorNote}
        onClose={() => { setEditorOpen(false); setEditorNote(null) }}
        onSave={(title, content, color) => {
          if (editorNote) onUpdateNote(editorNote.id, title, content, color)
          else onCreateNote(title, content, color)
        }}
      />

      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {mode === 'files' ? t('favorite.clearFilesConfirmTitle') : t('favorite.clearNotesConfirmTitle')}
            </AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogDescription>
            {mode === 'files'
              ? t('favorite.clearFilesConfirmDesc', { count: clearCount })
              : t('favorite.clearNotesConfirmDesc', { count: clearCount })}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" className="modal-danger-btn" onClick={clearAll}>
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
