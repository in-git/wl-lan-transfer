import { useEffect, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { ExternalLink } from 'lucide-react'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import FilePreviewModal from './FilePreview'
import { fileExt, fileKind, formatSize, formatTime } from '../lib/format'
import { isRichHtmlMessage, sanitizeRichHtml } from '../lib/richHtml'
import type { ChatMessage } from '../types'

const TEXT_EXTS = new Set([
  'txt', 'md', 'csv', 'log', 'json', 'js', 'jsx', 'ts', 'tsx',
  'html', 'htm', 'css', 'scss', 'py', 'rs', 'java', 'go', 'c', 'cpp', 'h', 'yml', 'yaml',
])

interface FileViewerProps {
  open: boolean
  onClose: () => void
  file: ChatMessage | null
  onOpen?: (path: string) => void
}

type ViewerMode = 'rich' | 'text' | 'image' | 'other'

function viewerMode(file: ChatMessage | null): ViewerMode {
  if (!file) return 'other'
  if (file.kind === 'text') {
    return isRichHtmlMessage(file.text) ? 'rich' : 'text'
  }
  const ext = file.fileName?.split('.').pop()?.toLowerCase() ?? ''
  const path = file.filePath
  if (!path) return 'other'
  if (ext === 'html' || ext === 'htm') return 'rich'
  if (fileKind(file.fileName) === 'image') return 'image'
  if (TEXT_EXTS.has(ext)) return 'text'
  return 'other'
}

export default function FileViewer({ open, onClose, file, onOpen }: FileViewerProps) {
  const mode = viewerMode(file)
  const [content, setContent] = useState('')
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [imageFailed, setImageFailed] = useState(false)

  const path = file?.filePath ?? null
  const fileName = file?.fileName
  const description = file
    ? `${formatTime(file.senderTs || file.ts)}${file.peerName ? ` · ${file.peerName}` : ''}`
    : ''
  const title = mode === 'rich'
    ? '富文本消息'
    : mode === 'text'
      ? '文本消息'
      : fileName ?? '文件预览'

  useEffect(() => setImageFailed(false), [path, fileName])

  useEffect(() => {
    if (!open || !file || (mode !== 'rich' && mode !== 'text')) return
    setContent('')
    setState('loading')
    const controller = new AbortController()

    const load = mode === 'rich' && file.kind === 'text' && file.text
      ? Promise.resolve(file.text)
      : fetch(convertFileSrc(file.filePath as string), { signal: controller.signal })
        .then((response) => {
          if (!response.ok) throw new Error(String(response.status))
          return response.text()
        })

    load
      .then((raw) => {
        setContent(raw.slice(0, 2_000_000))
        setState('done')
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setState('error')
      })
    return () => controller.abort()
  }, [open, file, mode])

  if (mode === 'other' && path) {
    return (
      <FilePreviewModal
        open={open}
        path={path}
        fileName={fileName}
        fileSize={file?.fileSize}
        onClose={onClose}
        onOpen={onOpen}
      />
    )
  }

  const imageSrc = path ? convertFileSrc(path) : ''
  const richHtml = mode === 'rich' && content
    ? sanitizeRichHtml(content)
    : ''

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="file-viewer-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="file-viewer-stage">
          {mode === 'rich' && state === 'loading' && <p className="file-preview-hint">正在读取富文本内容…</p>}
          {mode === 'rich' && state === 'error' && <p className="file-preview-hint">富文本读取失败，请尝试用系统程序打开。</p>}
          {mode === 'rich' && state === 'done' && (
            <div className="rich-text-content" dangerouslySetInnerHTML={{ __html: richHtml }} />
          )}
          {mode === 'text' && file?.kind === 'text' && (
            <pre className="file-preview-text">{file.text ?? ''}</pre>
          )}
          {mode === 'text' && file?.kind !== 'text' && state === 'loading' && (
            <p className="file-preview-hint">正在读取文件内容…</p>
          )}
          {mode === 'text' && file?.kind !== 'text' && state === 'error' && (
            <p className="file-preview-hint">文件读取失败，请尝试用系统程序打开。</p>
          )}
          {mode === 'text' && file?.kind !== 'text' && state === 'done' && (
            <pre className="file-preview-text">{content}</pre>
          )}
          {mode === 'image' && !imageFailed && (
            <img
              className="file-preview-full"
              src={imageSrc}
              alt={fileName ?? '图片预览'}
              onError={() => setImageFailed(true)}
            />
          )}
          {mode === 'image' && imageFailed && (
            <div className="file-preview-unsupported">
              <p>图片预览失败</p>
              <p className="file-preview-hint">
                {fileName ?? '未命名图片'} · {formatSize(file?.fileSize)} · {fileExt(fileName)}
              </p>
              {path && onOpen && (
                <Button variant="outline" size="sm" onClick={() => onOpen(path)}>
                  <ExternalLink size={14} />
                  使用系统程序打开
                </Button>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
