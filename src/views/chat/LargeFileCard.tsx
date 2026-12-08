import { useEffect, useRef, useState } from 'react'
import { Ban, ExternalLink, FolderOpen, Pause, Play, Star } from 'lucide-react'
import FileActions from '../../components/file/FileActions'
import FileCard from '../../components/file/FileCard'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { formatDuration, formatSize, formatSpeed } from '../../lib/format'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface LargeFileCardProps {
  message: ChatMessage
  missing: boolean
  isOut: boolean
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleFavorite: (id: string) => void
  onCancelReceive: (id: string, peerId: string) => void
  onSetSendPaused: (id: string, paused: boolean) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
}

/** 根据进度增量估算传输速度，做平滑处理 */
function useTransferSpeed(transferred: number, active: boolean): number {
  const [speed, setSpeed] = useState(0)
  const sampleRef = useRef<{ time: number; bytes: number } | null>(null)

  useEffect(() => {
    if (!active) {
      sampleRef.current = null
      setSpeed(0)
      return
    }
    const now = performance.now()
    const prev = sampleRef.current
    sampleRef.current = { time: now, bytes: transferred }
    if (!prev || transferred <= prev.bytes) return
    const elapsed = (now - prev.time) / 1000
    if (elapsed <= 0) return
    const instant = (transferred - prev.bytes) / elapsed
    setSpeed((current) => (current > 0 ? current * 0.6 + instant * 0.4 : instant))
  }, [transferred, active])

  // 长时间没有新进度时把速度降为 0，避免展示过期数据
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      const sample = sampleRef.current
      if (sample && performance.now() - sample.time > 2500) setSpeed(0)
    }, 500)
    return () => window.clearInterval(timer)
  }, [active])

  return active ? speed : 0
}

export default function LargeFileCard({
  message,
  missing,
  isOut,
  onOpen,
  onReveal,
  onToggleFavorite,
  onCancelReceive,
  onSetSendPaused,
  onNativeDrag,
}: LargeFileCardProps) {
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
  const active = message.status === 'sending' || message.status === 'receiving'
  const paused = message.status === 'paused'
  // 进度到 100% 后隐藏进度条与状态文本（状态可能尚未切到 done）
  const progressComplete = percent >= 100
  const showProgress = inProgress && !progressComplete
  const showStatusText = !(inProgress && progressComplete)
  const canTogglePause = isOut && (message.status === 'sending' || paused)

  const statusText = missing
    ? t('chat.fileExpired')
    : message.status === 'done'
      ? t('chat.transferDone')
      : message.status === 'failed'
        ? isOut
          ? t('chat.sendFailed')
          : t('chat.receiveFailed')
        : message.status === 'paused'
          ? `${t('chat.paused')} · ${percent}%`
          : message.status === 'sending'
            ? t('chat.sendingProgress', { percent })
            : t('chat.receivingProgress', { percent })

  const speed = useTransferSpeed(transferred, active)
  const remainingBytes = Math.max(0, size - transferred)
  const speedText =
    active && !progressComplete && speed > 0
      ? t('chat.speedRemaining', {
          speed: formatSpeed(speed),
          time: formatDuration(remainingBytes / speed),
        })
      : ''

  return (
    <FileCard
      fileName={message.fileName}
      className="large-file-card"
      meta={
        <>
          {formatSize(size)}
          {speedText ? ` · ${speedText}` : showStatusText ? ` · ${statusText}` : ''}
        </>
      }
      statusClassName={message.status}
      path={isOut && message.status === 'done' ? message.filePath : null}
      draggable={Boolean(message.filePath && !missing)}
      onDragStart={(event) => {
        if (!message.filePath || missing) return
        // 交给后端 CF_HDROP 原生拖拽，外部应用才能识别为真正的文件
        event.preventDefault()
        onNativeDrag(message.filePath, false)
      }}
    >
        {(showProgress || canTogglePause) && (
          <div className="progress-row">
            {showProgress && (
              <div className="progress">
                <span style={{ width: `${percent}%` }} />
              </div>
            )}
            {canTogglePause && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="file-pause-btn"
                    aria-label={paused ? t('chat.resumeSend') : t('chat.pauseSend')}
                    onClick={() => onSetSendPaused(message.id, !paused)}
                  >
                    {paused ? <Play size={13} /> : <Pause size={13} />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{paused ? t('chat.resumeSend') : t('chat.pauseSend')}</TooltipContent>
              </Tooltip>
            )}
          </div>
        )}
        {inProgress && !isOut && (
          <FileActions
            actions={[
              {
                icon: Ban,
                label: t('chat.cancelReceive'),
                tooltip: t('chat.cancelReceive'),
                onClick: () => onCancelReceive(message.id, message.peerId),
                className: 'destructive',
              },
            ]}
          />
        )}
        {!inProgress && message.filePath && !missing && (
          <FileActions
            actions={[
              {
                icon: ExternalLink,
                label: t('common.open'),
                tooltip: t('chat.openFile'),
                onClick: () => onOpen(message.filePath as string),
              },
              {
                icon: FolderOpen,
                label: t('chat.showInFolder'),
                tooltip: t('chat.showInFolder'),
                onClick: () => onReveal(message.filePath as string),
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
      </FileCard>
  )
}
