import { useEffect, useRef, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { Play } from 'lucide-react'
import FileTypeIcon from './FileTypeIcon'
import { fileExt, fileKind } from '../../lib/format'
import { useT } from '../../i18n'

const TEXT_EXTS = new Set([
  'txt', 'md', 'csv', 'log', 'json', 'js', 'jsx', 'ts', 'tsx',
  'html', 'htm', 'css', 'scss', 'py', 'rs', 'java', 'go', 'c', 'cpp', 'h', 'yml', 'yaml',
])

function toSrc(path: string): string {
  return convertFileSrc(path)
}

export function isTextPreview(fileName?: string | null): boolean {
  if (!fileName) return false
  return TEXT_EXTS.has(fileName.split('.').pop()?.toLowerCase() ?? '')
}

export function isPdf(fileName?: string | null): boolean {
  return fileName?.split('.').pop()?.toLowerCase() === 'pdf'
}

function PreviewIcon({ fileName, size = 22 }: { fileName?: string | null; size?: number }) {
  return <FileTypeIcon fileName={fileName} size={size} />
}

interface FilePreviewTileProps {
  path: string
  fileName?: string | null
  className?: string
  onPreview: () => void
  compact?: boolean
}

export function FilePreviewTile({ path, fileName, className, onPreview, compact = false }: FilePreviewTileProps) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  /** 视频仅在进入视口后才挂载，避免大量卡片的媒体元素同时解码 */
  const [visible, setVisible] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const kind = fileKind(fileName)
  const classes = ['file-preview-tile', className].filter(Boolean).join(' ')
  const src = toSrc(path)

  useEffect(() => setFailed(false), [path, fileName])

  useEffect(() => {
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
      { rootMargin: '240px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [path])

  const open = () => onPreview()

  if (failed) {
    return (
      <div
        ref={rootRef}
        className={`${classes} file-preview-fallback`}
        role="button"
        tabIndex={0}
        onClick={open}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') open() }}
      >
        <PreviewIcon fileName={fileName} />
        {!compact && <span>{t('file.previewUnavailable')}</span>}
      </div>
    )
  }

  /** 预览主体互斥渲染，避免文字/代码类文件同时命中多个分支出现重复图标 */
  const renderBody = () => {
    if (kind === 'image') {
      return (
        <img
          className="file-preview-media"
          src={src}
          alt={fileName ?? t('file.imagePreview')}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      )
    }
    if (kind === 'video') {
      return (
        <>
          {visible && (
            <video
              className="file-preview-media"
              src={`${src}#t=0.1`}
              preload="metadata"
              muted
              playsInline
              onError={() => setFailed(true)}
            />
          )}
          <span className="file-preview-play"><Play size={22} /></span>
        </>
      )
    }
    if (kind === 'audio') {
      return (
        <span className="file-preview-audio">
          <FileTypeIcon fileName={fileName} size={compact ? 18 : 26} />
          {!compact && <span>{t('file.audioClickToPlay')}</span>}
        </span>
      )
    }
    if (isPdf(fileName)) {
      return (
        <span className="file-preview-doc">
          <FileTypeIcon fileName={fileName} size={compact ? 20 : 30} />
          {!compact && <span>{t('file.pdfClickToView')}</span>}
        </span>
      )
    }
    if (isTextPreview(fileName)) {
      return (
        <span className="file-preview-doc">
          <FileTypeIcon fileName={fileName} size={compact ? 20 : 30} />
          {!compact && <span>{fileExt(fileName)} · {t('file.clickToView')}</span>}
        </span>
      )
    }
    return (
      <span className="file-preview-doc">
        <PreviewIcon fileName={fileName} size={compact ? 20 : 30} />
        {!compact && <span>{fileExt(fileName)} · {t('file.clickToView')}</span>}
      </span>
    )
  }

  return (
    <div
      ref={rootRef}
      className={classes}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') open() }}
    >
      {renderBody()}
    </div>
  )
}
