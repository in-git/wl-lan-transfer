import { useState } from 'react'
import { Star } from 'lucide-react'
import FileActions from '../../components/FileActions'
import FileTile from '../../components/FileTile'
import FileViewer from '../../components/FileViewer'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { fileKind, formatTime } from '../../lib/format'
import { isRichHtmlMessage } from '../../lib/richHtml'
import { api } from '../../lib/api'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import type { ChatMessage } from '../../types'

interface ImportantFilesViewProps {
  files: ChatMessage[]
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleStar: (id: string) => void
  onNativeDrag?: (path: string, shiftKey: boolean) => void
}

export default function ImportantFilesView({
  files,
  onOpen,
  onToggleStar,
  onNativeDrag,
}: ImportantFilesViewProps) {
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

  const renderNote = (note: ChatMessage, index: number, hasMore = false) => {
    const rich = isRichHtmlMessage(note.text)
    const open = () => {
      if (hasMore) setNotesModalOpen(true)
      else setViewerFile(note)
    }
    return (
      <div
        className={`important-note tone-${index % 4}${hasMore ? ' has-more' : ''}`}
        key={note.id}
      >
        <div className="important-note-head">
          <span className="important-note-meta">
            {formatTime(note.senderTs || note.ts)} · {note.peerName}
          </span>
          <span onClick={(event) => event.stopPropagation()}>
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
                    renderNote(note, index, extraNotes > 0 && index === visibleNotes.length - 1),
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
            {notes.map((note, index) => renderNote(note, index))}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
