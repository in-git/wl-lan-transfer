import { useState } from 'react'
import { Copy, Download, Send, Star } from 'lucide-react'
import FileActions from '../../components/FileActions'
import FileTile from '../../components/FileTile'
import FileViewer from '../../components/FileViewer'
import { useDevicePicker } from '../../components/DevicePicker'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { fileKind, formatTime } from '../../lib/format'
import { isRichHtmlMessage, plainTextFromRichHtml } from '../../lib/richHtml'
import { api } from '../../lib/api'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import type { ChatMessage } from '../../types'

interface ImportantFilesViewProps {
  files: ChatMessage[]
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleStar: (id: string) => void
  onSendMessages: (peerId: string, messages: ChatMessage[]) => void
  onNativeDrag?: (path: string, shiftKey: boolean) => void
}

export default function ImportantFilesView({
  files,
  onOpen,
  onReveal,
  onToggleStar,
  onSendMessages,
  onNativeDrag,
}: ImportantFilesViewProps) {
  const { pickDevice } = useDevicePicker()
  const [viewerFile, setViewerFile] = useState<ChatMessage | null>(null)
  const [notesModalOpen, setNotesModalOpen] = useState(false)
  const notes = files.filter((file) => file.kind === 'text')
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
    void api.openImages(imagePaths, path)
  }

  const noteText = (note: ChatMessage) =>
    isRichHtmlMessage(note.text) ? plainTextFromRichHtml(note.text ?? '') : note.text ?? ''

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
    const targetId = await pickDevice({
      title: '发送便签',
      description: '选择一台在线设备接收这条便签',
    })
    if (targetId) onSendMessages(targetId, [note])
  }

  const renderNote = (note: ChatMessage, hasMore = false) => {
    const rich = isRichHtmlMessage(note.text)
    const open = () => {
      if (hasMore) setNotesModalOpen(true)
      else setViewerFile(note)
    }
    return (
      <div className={`important-note${hasMore ? ' has-more' : ''}`} key={note.id}>
        <div className="important-note-head">
          <span className="important-note-meta">
            {formatTime(note.senderTs || note.ts)} · {note.peerName}
          </span>
          {hasMore && (
            <button
              type="button"
              className="important-note-more"
              aria-label={`查看全部 ${notes.length} 条便签`}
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
                  label: '取消星标',
                  tooltip: '取消星标',
                  onClick: () => onToggleStar(note.id),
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
          {rich ? (
            <div className="important-note-hint">富文本，点击查看</div>
          ) : (
            <div className="important-note-text">{note.text}</div>
          )}
        </div>
        <div className="important-note-actions">
          <FileActions
            actions={[
              {
                icon: Copy,
                label: '复制便签',
                tooltip: '复制便签',
                onClick: () => void copyNote(note),
              },
              {
                icon: Download,
                label: '下载便签',
                tooltip: '下载为 txt',
                onClick: () => void downloadNote(note),
              },
              {
                icon: Send,
                label: '发送便签',
                tooltip: '发送到设备',
                onClick: () => void sendNote(note),
              },
            ]}
          />
        </div>
        <span className="important-note-fold" aria-hidden="true" />
      </div>
    )
  }

  return (
    <section className="important-panel">
      <header className="important-header">
        <div className="important-title">
          <Star size={18} fill="currentColor" />
          <span>重要消息</span>
          <em>({files.length})</em>
        </div>
      </header>

      <div className="important-list">
        {files.length === 0 ? (
          <div className="important-empty">
            <Star size={36} />
            <h3>还没有重要消息</h3>
            <p>在聊天消息或文件列表上点击星标图标即可添加</p>
          </div>
        ) : (
          <>
            {notes.length > 0 && (
              <section className="important-section">
                <div className="important-section-head">
                  便签<em>({notes.length})</em>
                </div>
                <div className="important-notes">
                  {visibleNotes.map((note, index) =>
                    renderNote(note, extraNotes > 0 && index === visibleNotes.length - 1),
                  )}
                </div>
              </section>
            )}

            {fileMessages.length > 0 && (
              <section className="important-section">
                <div className="important-section-head">
                  文件<em>({fileMessages.length})</em>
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
                            {missing ? ' · 文件已失效' : ''}
                          </>
                        }
                        onOpen={onOpen}
                        onOpenImage={openImage}
                        onNativeDrag={
                          onNativeDrag ? (target) => onNativeDrag(target, false) : undefined
                        }
                        onToggleStar={() => onToggleStar(file.id)}
                      />
                    )
                  })}
                </div>
              </section>
            )}
          </>
        )}
      </div>

      <FileViewer
        open={Boolean(viewerFile)}
        file={viewerFile}
        onClose={() => setViewerFile(null)}
        onOpen={onOpen}
      />

      <Dialog open={notesModalOpen} onOpenChange={setNotesModalOpen}>
        <DialogContent className="notes-modal">
          <DialogHeader>
            <DialogTitle>全部便签 · {notes.length}</DialogTitle>
            <DialogDescription>点击任意便签查看完整内容</DialogDescription>
          </DialogHeader>
          <div className="notes-modal-grid">
            {notes.map((note) => renderNote(note))}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
