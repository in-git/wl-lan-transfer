import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { CircleStop, ExternalLink, FolderOpen, Pause, Play, Star } from 'lucide-react'
import FileActions from '../../components/file/FileActions'
import FileTypeIcon from '../../components/file/FileTypeIcon'
import { fileExt, formatSize } from '../../lib/format'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface VideoCardProps {
  message: ChatMessage
  missing: boolean
  isOut: boolean
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleFavorite: (id: string) => void
  onCancelReceive: (id: string, peerId: string) => void
  onSetReceivePaused: (id: string, paused: boolean) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
}

/** 聊天视频消息：外层仅承担 padding，视频铺满卡片，点击直接播放（不弹模态框） */
export default function VideoCard({
  message,
  missing,
  isOut,
  onOpen,
  onReveal,
  onToggleFavorite,
  onCancelReceive,
  onSetReceivePaused,
  onNativeDrag,
}: VideoCardProps) {
  const t = useT()
  const size = message.fileSize ?? 0
  const transferred = message.transferred ?? (message.status === 'done' ? size : 0)
  const percent =
    size > 0
      ? Math.min(100, Math.round((transferred / size) * 100))
      : message.status === 'done'
        ? 100
        : 0
  const inProgress =
    message.status === 'sending' || message.status === 'receiving' || message.status === 'paused'
  const progressComplete = percent >= 100
  const showProgress = inProgress && !progressComplete

  const path = message.filePath
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  /** 视频宽高比（宽 / 高）：读取元数据后让卡片按真实分辨率收放，避免竖屏视频出现黑边 */
  const [aspectRatio, setAspectRatio] = useState<number | null>(null)

  useEffect(() => {
    setPlaying(false)
    setFailed(false)
    setAspectRatio(null)
  }, [path])

  if (!path || missing) return null

  const play = () => {
    void videoRef.current?.play()
  }

  return (
    <div
      className="video-card"
      draggable
      style={aspectRatio ? ({ '--video-ar': aspectRatio } as CSSProperties) : undefined}
      onDragStart={(event) => {
        event.preventDefault()
        onNativeDrag(path, false)
      }}
    >
      {failed ? (
        <div className="video-card-fallback">
          <FileTypeIcon fileName={message.fileName} size={36} />
          <span>{t('chat.previewUnavailable')}</span>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            className="video-card-media"
            src={`${convertFileSrc(path)}#t=0.1`}
            preload="metadata"
            playsInline
            controls
            draggable={false}
            onLoadedMetadata={(event) => {
              const { videoWidth, videoHeight } = event.currentTarget
              if (videoWidth > 0 && videoHeight > 0) setAspectRatio(videoWidth / videoHeight)
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => setFailed(true)}
          />
          {!playing && (
            <button type="button" className="video-card-play" aria-label={t('chat.playVideo')} onClick={play}>
              <span>
                <Play size={24} fill="currentColor" />
              </span>
            </button>
          )}
        </>
      )}

      <span className="file-size-badge">{formatSize(size)}</span>
      {showProgress && (
        <div className="progress">
          <span style={{ width: `${percent}%` }} />
        </div>
      )}
      {inProgress && !isOut && (
        <FileActions
          as="span"
          className="video-card-actions"
          actions={[
            {
              icon: message.status === 'paused' ? Play : Pause,
              label: message.status === 'paused' ? t('task.resume') : t('task.pause'),
              tooltip: message.status === 'paused' ? t('task.resume') : t('task.pause'),
              onClick: () => onSetReceivePaused(message.id, message.status !== 'paused'),
            },
            {
              icon: CircleStop,
              label: t('chat.cancelReceive'),
              tooltip: t('chat.cancelReceive'),
              onClick: () => onCancelReceive(message.id, message.peerId),
              className: 'destructive',
            },
          ]}
        />
      )}
      {!inProgress && (
        <FileActions
          as="span"
          className="video-card-actions"
          actions={[
            {
              icon: ExternalLink,
              label: t('common.open'),
              tooltip: t('chat.openFile'),
              onClick: () => onOpen(path),
            },
            {
              icon: FolderOpen,
              label: t('chat.showInFolder'),
              tooltip: t('chat.showInFolder'),
              onClick: () => onReveal(path),
            },
            {
              icon: Star,
              iconProps: { fill: message.favorited ? 'currentColor' : 'none' },
              label: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
              tooltip: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
              onClick: () => onToggleFavorite(message.id),
              className: message.favorited ? 'starred' : '',
            },
          ]}
        />
      )}
      <div className="file-ext">{fileExt(message.fileName)}</div>
    </div>
  )
}
