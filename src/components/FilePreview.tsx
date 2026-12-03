import { useEffect, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { ExternalLink, FileText, Play } from 'lucide-react'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'
import {
  IconArchive,
  IconCode,
  IconFile,
  IconImage,
  IconMusic,
  IconVideo,
} from './Icons'
import { fileExt, fileKind, formatSize, type FileKind } from '../lib/format'

const TEXT_EXTS = new Set([
  'txt', 'md', 'csv', 'log', 'json', 'js', 'jsx', 'ts', 'tsx',
  'html', 'htm', 'css', 'scss', 'py', 'rs', 'java', 'go', 'c', 'cpp', 'h', 'yml', 'yaml',
])

function toSrc(path: string): string {
  return convertFileSrc(path)
}

function isTextPreview(fileName?: string | null): boolean {
  if (!fileName) return false
  return TEXT_EXTS.has(fileName.split('.').pop()?.toLowerCase() ?? '')
}

function isPdf(fileName?: string | null): boolean {
  return fileName?.split('.').pop()?.toLowerCase() === 'pdf'
}

function PreviewIcon({ kind, size = 22 }: { kind: FileKind; size?: number }) {
  if (kind === 'image') return <IconImage size={size} />
  if (kind === 'video') return <IconVideo size={size} />
  if (kind === 'audio') return <IconMusic size={size} />
  if (kind === 'archive') return <IconArchive size={size} />
  if (kind === 'code') return <IconCode size={size} />
  return <IconFile size={size} />
}

interface FilePreviewTileProps {
  path: string
  fileName?: string | null
  className?: string
  onPreview: () => void
}

export function FilePreviewTile({ path, fileName, className, onPreview }: FilePreviewTileProps) {
  const [failed, setFailed] = useState(false)
  const kind = fileKind(fileName)
  const classes = ['file-preview-tile', className].filter(Boolean).join(' ')
  const src = toSrc(path)

  useEffect(() => setFailed(false), [path, fileName])

  const open = () => onPreview()

  if (failed) {
    return (
      <div
        className={`${classes} file-preview-fallback`}
        role="button"
        tabIndex={0}
        onClick={open}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') open() }}
      >
        <PreviewIcon kind={kind} />
        <span>预览不可用</span>
      </div>
    )
  }

  return (
    <div
      className={classes}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') open() }}
    >
      {kind === 'image' && (
        <img
          className="file-preview-media"
          src={src}
          alt={fileName ?? '图片预览'}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
      {kind === 'video' && (
        <>
          <video
            className="file-preview-media"
            src={`${src}#t=0.1`}
            preload="metadata"
            muted
            playsInline
            onError={() => setFailed(true)}
          />
          <span className="file-preview-play"><Play size={22} /></span>
        </>
      )}
      {kind === 'audio' && (
        <span className="file-preview-audio">
          <IconMusic size={26} />
          <span>音频 · 点击播放</span>
        </span>
      )}
      {isPdf(fileName) && (
        <span className="file-preview-doc">
          <FileText size={30} />
          <span>PDF · 点击查看</span>
        </span>
      )}
      {isTextPreview(fileName) && (
        <span className="file-preview-doc">
          <IconCode size={30} />
          <span>{fileExt(fileName)} · 点击查看</span>
        </span>
      )}
      {(kind === 'archive' || kind === 'file' || (kind === 'doc' && !isPdf(fileName) && !isTextPreview(fileName))) && (
        <span className="file-preview-doc">
          <PreviewIcon kind={kind} size={30} />
          <span>{fileExt(fileName)} · 点击查看</span>
        </span>
      )}
    </div>
  )
}

interface FilePreviewModalProps {
  open: boolean
  path: string | null
  fileName?: string | null
  fileSize?: number | null
  onClose: () => void
  onOpen?: (path: string) => void
}

export default function FilePreviewModal({
  open,
  path,
  fileName,
  fileSize,
  onClose,
  onOpen,
}: FilePreviewModalProps) {
  const kind = fileKind(fileName)
  const [text, setText] = useState('')
  const [textState, setTextState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const [mediaFailed, setMediaFailed] = useState(false)

  useEffect(() => setMediaFailed(false), [path, fileName])

  const textMode = isTextPreview(fileName)
  const pdfMode = isPdf(fileName)
  const src = path ? toSrc(path) : ''

  useEffect(() => {
    if (!open || !path || !textMode) return
    setTextState('loading')
    const controller = new AbortController()
    fetch(toSrc(path), { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status))
        return response.text()
      })
      .then((content) => {
        setText(content.slice(0, 200_000))
        setTextState('done')
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setTextState('error')
      })
    return () => controller.abort()
  }, [open, path, textMode])

  let body: React.ReactNode

  if (mediaFailed) {
    body = (
      <div className="file-preview-unsupported">
        <PreviewIcon kind={kind} size={48} />
        <p>此文件无法在当前窗口预览</p>
      </div>
    )
  } else if (kind === 'image') {
    body = <img className="file-preview-full" src={src} alt={fileName ?? '图片预览'} onError={() => setMediaFailed(true)} />
  } else if (kind === 'video') {
    body = <video className="file-preview-full" src={src} controls autoPlay playsInline onError={() => setMediaFailed(true)} />
  } else if (kind === 'audio') {
    body = (
      <div className="file-preview-audio-full">
        <IconMusic size={56} />
        <audio src={src} controls autoPlay onError={() => setMediaFailed(true)} />
      </div>
    )
  } else if (pdfMode) {
    body = <iframe className="file-preview-iframe" src={src} title={fileName ?? 'PDF 预览'} />
  } else if (textMode) {
    body = (
      <div className="file-preview-text-wrap">
        {textState === 'loading' && <p className="file-preview-hint">正在读取文件内容…</p>}
        {textState === 'error' && <p className="file-preview-hint">文件读取失败，请尝试用系统程序打开。</p>}
        {textState === 'done' && <pre className="file-preview-text">{text}</pre>}
      </div>
    )
  } else {
    body = (
      <div className="file-preview-unsupported">
        <PreviewIcon kind={kind} size={48} />
        <p>{fileName ?? '未命名文件'}</p>
        <p className="file-preview-hint">
          {fileExt(fileName)} · {formatSize(fileSize)} · 此类型暂不支持内嵌预览
        </p>
        {path && onOpen && (
          <Button variant="outline" size="sm" onClick={() => onOpen(path)}>
            <ExternalLink size={14} />
            使用系统程序打开
          </Button>
        )}
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="file-preview-dialog">
        <DialogTitle className="file-preview-title">{fileName ?? '文件预览'}</DialogTitle>
        <div className="file-preview-stage">{body}</div>
      </DialogContent>
    </Dialog>
  )
}
