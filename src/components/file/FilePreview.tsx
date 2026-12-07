import { useEffect, useState } from 'react'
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
        <PreviewIcon fileName={fileName} />
        {!compact && <span>{t('file.previewUnavailable')}</span>}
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
          alt={fileName ?? t('file.imagePreview')}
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
          <FileTypeIcon fileName={fileName} size={compact ? 18 : 26} />
          {!compact && <span>{t('file.audioClickToPlay')}</span>}
        </span>
      )}
      {isPdf(fileName) && (
        <span className="file-preview-doc">
          <FileTypeIcon fileName={fileName} size={compact ? 20 : 30} />
          {!compact && <span>{t('file.pdfClickToView')}</span>}
        </span>
      )}
      {isTextPreview(fileName) && (
        <span className="file-preview-doc">
          <FileTypeIcon fileName={fileName} size={compact ? 20 : 30} />
          {!compact && <span>{fileExt(fileName)} · {t('file.clickToView')}</span>}
        </span>
      )}
      {(kind === 'archive' || kind === 'file' || (kind === 'doc' && !isPdf(fileName) && !isTextPreview(fileName))) && (
        <span className="file-preview-doc">
          <PreviewIcon fileName={fileName} size={compact ? 20 : 30} />
          {!compact && <span>{fileExt(fileName)} · {t('file.clickToView')}</span>}
        </span>
      )}
    </div>
  )
}
