import { useState } from 'react'
import { Copy, Download, MessageSquare, Send, Star } from 'lucide-react'
import FileActions from '../../components/file/FileActions'
import FileTile from '../../components/file/FileTile'
import NotePreview from '../../components/file/NotePreview'
import { FavoriteFilesAnimation } from '../../components/animations'
import QrCodeModal from '../../components/QrCodeModal'
import { useDevicePicker } from '../../components/DevicePicker'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { fileKind, formatTime } from '../../lib/format'
import {
  NOTE_COLORS,
  getNoteColor,
  setNoteColor,
  type NoteColorId,
} from '../../lib/noteColors'
import { isRichHtmlMessage, plainTextFromRichHtml } from '../../lib/richHtml'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import type { ChatMessage } from '../../types'

interface FavoriteFilesViewProps {
  /** files：只显示收藏文件；messages：只显示收藏消息 */
  mode: 'files' | 'messages'
  files: ChatMessage[]
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleFavorite: (id: string) => void
  onSendMessages: (peerId: string, messages: ChatMessage[]) => void
  onDownload?: (path: string) => void
  onNativeDrag?: (path: string, shiftKey: boolean) => void
  onFileOpening?: () => void
}

export default function FavoriteFilesView({
  mode,
  files,
  onOpen,
  onReveal,
  onToggleFavorite,
  onSendMessages,
  onDownload,
  onNativeDrag,
  onFileOpening,
}: FavoriteFilesViewProps) {
  const { pickDevice } = useDevicePicker()
  const t = useT()
  const [qrPath, setQrPath] = useState<string | null>(null)
  const [previewNote, setPreviewNote] = useState<ChatMessage | null>(null)
  const [notesModalOpen, setNotesModalOpen] = useState(false)
  const [colorMenuId, setColorMenuId] = useState<string | null>(null)
  const [noteColors, setNoteColors] = useState<Record<string, NoteColorId>>({})
  const notes = mode === 'messages' ? files : files.filter((file) => file.kind === 'text')
  const visibleNotes = notes.slice(0, 6)
  const extraNotes = notes.length - visibleNotes.length
  const fileMessages = files.filter((file) => file.kind !== 'text')
  const paths = fileMessages
    .map((file) => file.filePath)
    .filter((path): path is string => Boolean(path))
  const missingFiles = useMissingFiles(paths)
  const imagePaths = fileMessages
    .filter((file) => file.filePath && fileKind(file.fileName) === 'image')
    .map((file) => file.filePath as string)
  const openImage = (path: string) => {
    onFileOpening?.()
    void api.openImages(imagePaths, path)
  }

  const changeNoteColor = (id: string, color: NoteColorId) => {
    setNoteColor(id, color)
    setNoteColors((prev) => ({ ...prev, [id]: color }))
    setColorMenuId(null)
  }

  const noteText = (note: ChatMessage) =>
    isRichHtmlMessage(note.text) ? plainTextFromRichHtml(note.text ?? '') : note.text ?? ''

  const colorLabel = (color: NoteColorId) => t(`favorite.color.${color}`)

  const openNote = async (note: ChatMessage) => {
    if (note.filePath) {
      onOpen(note.filePath)
      return
    }
    const value = note.text ?? ''
    if (!value.trim()) return
    try {
      const path = isRichHtmlMessage(value)
        ? await api.saveRichHtmlFile(value)
        : await api.saveTextNote(value)
      onOpen(path)
    } catch { /* 保存失败时保持静默 */ }
  }

  const shareFile = async (file: ChatMessage) => {
    const targetId = await pickDevice({ title: t('favorite.shareFile') })
    if (targetId) onSendMessages(targetId, [file])
  }

  const copyNote = async (note: ChatMessage) => {
    const value = noteText(note)
    if (!value) return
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

  const downloadNote = async (note: ChatMessage) => {
    const value = noteText(note)
    if (!value) return
    try {
      const path = await api.saveTextNote(value)
      onReveal(path)
    } catch { /* 保存失败时保持静默 */ }
  }

  const sendNote = async (note: ChatMessage) => {
    const targetId = await pickDevice({ title: t('favorite.sendNote') })
    if (targetId) onSendMessages(targetId, [note])
  }

  const renderNote = (note: ChatMessage, hasMore = false) => {
    const rich = isRichHtmlMessage(note.text)
    const richFile = note.kind !== 'text'
    const open = () => {
      if (hasMore) {
        setNotesModalOpen(true)
        return
      }
      if (richFile) {
        void openNote(note)
        return
      }
      setNotesModalOpen(false)
      setPreviewNote(note)
    }
    const color = noteColors[note.id] ?? getNoteColor(note.id)
    return (
      <ContextMenu
        key={note.id}
        open={colorMenuId === note.id}
        onOpenChange={(open) => setColorMenuId(open ? note.id : null)}
      >
        <ContextMenuTrigger asChild>
      <div className={`important-note note-color-${color}${hasMore ? ' has-more' : ''}`}>
        <div className="important-note-head">
          <span className="important-note-meta">
            {formatTime(note.senderTs || note.ts)} · {note.peerName}
          </span>
          {hasMore && (
            <button
              type="button"
              className="important-note-more"
              aria-label={t('favorite.viewAllNotes', { count: notes.length })}
              onClick={() => setNotesModalOpen(true)}
            >
              +{extraNotes}
            </button>
          )}
          <span className="important-note-star" onClick={(event) => event.stopPropagation()}>
            <FileActions
              actions={[
                {
                  icon: Star,
                  iconProps: { fill: 'currentColor' },
                  label: t('favorite.unfavorite'),
                  tooltip: t('favorite.unfavorite'),
                  onClick: () => onToggleFavorite(note.id),
                  className: 'starred',
                },
              ]}
            />
          </span>
        </div>
        <div
          className="important-note-body"
          role="button"
          tabIndex={0}
          onClick={open}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            open()
          }}
        >
          {richFile || rich ? (
            <div className="important-note-hint">{t('favorite.richTextHint')}</div>
          ) : (
            <div className="important-note-text">{note.text}</div>
          )}
        </div>
        {!richFile && (
          <div className="important-note-actions">
          <FileActions
            actions={[
              {
                icon: Copy,
                label: t('favorite.copyNote'),
                tooltip: t('favorite.copyNote'),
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
        )}
        <span className="important-note-fold" aria-hidden="true" />
      </div>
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
                onClick={() => changeNoteColor(note.id, item.id)}
              />
            ))}
          </div>
        </ContextMenuContent>
      </ContextMenu>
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
          <em>({files.length})</em>
        </div>
      </header>

      <div className="important-list">
        {files.length === 0 ? (
          <div className="important-empty">
            {mode === 'files' ? (
              <FavoriteFilesAnimation />
            ) : (
              <>
                <MessageSquare size={36} />
                <h3>{t('favorite.empty')}</h3>
                <p>{t('favorite.emptyHint')}</p>
              </>
            )}
          </div>
        ) : (
          <>
            {mode === 'messages' && notes.length > 0 && (
              <section className="important-section">
                <div className="important-section-head">
                  {t('favorite.notes')}<em>({notes.length})</em>
                </div>
                <div className="important-notes">
                  {visibleNotes.map((note, index) =>
                    renderNote(note, extraNotes > 0 && index === visibleNotes.length - 1),
                  )}
                </div>
              </section>
            )}

            {mode === 'files' && fileMessages.length > 0 && (
              <section className="important-section">
                <div className="important-section-head">
                  {t('favorite.files')}<em>({fileMessages.length})</em>
                </div>
                <div className="important-file-grid">
                  {fileMessages.map((file) => {
                    const path = file.filePath
                    const missing = !path || missingFiles.has(path)
                    return (
                      <FileTile
                        key={file.id}
                        file={file}
                        missing={missing}
                        variant="card"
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
                        onNativeDrag={
                          onNativeDrag ? (target) => onNativeDrag(target, false) : undefined
                        }
                        onToggleFavorite={() => onToggleFavorite(file.id)}
                      />
                    )
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </div>

      <QrCodeModal
        open={Boolean(qrPath)}
        path={qrPath}
        title={fileMessages.find((file) => file.filePath === qrPath)?.fileName ?? t('favorite.file')}
        onClose={() => setQrPath(null)}
      />

      <NotePreview
        note={previewNote}
        open={Boolean(previewNote)}
        onClose={() => setPreviewNote(null)}
        onCopy={previewNote ? () => void copyNote(previewNote) : undefined}
        onDownload={previewNote ? () => void downloadNote(previewNote) : undefined}
        onSend={previewNote ? () => void sendNote(previewNote) : undefined}
        onOpenExternal={previewNote ? () => void openNote(previewNote) : undefined}
        onToggleFavorite={
          previewNote
            ? () => {
                onToggleFavorite(previewNote.id)
                setPreviewNote((prev) => (prev ? { ...prev, favorited: !prev.favorited } : prev))
              }
            : undefined
        }
      />

      <Dialog open={notesModalOpen} onOpenChange={setNotesModalOpen}>
        <DialogContent className="notes-modal">
          <DialogHeader>
            <DialogTitle>{t('favorite.allNotes', { count: notes.length })}</DialogTitle>
            <DialogDescription>{t('favorite.allNotesHint')}</DialogDescription>
          </DialogHeader>
          <div className="notes-modal-grid">
            {notes.map((note) => renderNote(note))}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
