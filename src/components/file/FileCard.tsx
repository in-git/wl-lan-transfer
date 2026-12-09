import type { DragEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Check, Pause, Play } from 'lucide-react'
import FileActions, { type FileAction } from './FileActions'
import FileTypeIcon from './FileTypeIcon'
import TransferFlow from './TransferFlow'
import { fileExt, formatDuration, formatSize, formatSpeed, formatSpeedFixed, type FileTier } from '../../lib/format'
import { useTransferSpeed } from '../../hooks/useTransferSpeed'
import { useT } from '../../i18n'

interface FileCardProps {
  fileName?: string | null
  size: number
  /** 小 / 中 / 大三档，决定徽标、速度与进度条颜色 */
  tier: FileTier
  /** 页脚状态文案：已完成、发送失败、正在发送 · 62% 等 */
  statusText: string
  /** 状态颜色类名，如 failed */
  statusClassName?: string
  transferred?: number
  /** 后端记录的传输耗时（毫秒），完成态优先使用 */
  durationMs?: number
  /** 是否处于发送 / 接收中，用于计算速度 */
  active?: boolean
  paused?: boolean
  /** 发送方向：true 本机发出，false 接收 */
  isOut?: boolean
  /** 对方设备平台，用于传输动画按真实设备绘制 */
  peerPlatform?: string
  /** 卡片操作：大文件渲染在底部栏，小 / 中文件渲染在页脚 */
  actions?: FileAction[]
  /** 大文件环形进度可点击切换暂停 / 继续 */
  onTogglePause?: () => void
  /** 环形进度的无障碍文案与悬停提示 */
  pauseToggleLabel?: string
  /** 对方离线时禁用继续传输 */
  pauseToggleDisabled?: boolean
  className?: string
  onClick?: () => void
  draggable?: boolean
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void
}

/** 聊天文件消息：纸质文档卡 */
export default function FileCard({
  fileName,
  size,
  tier,
  statusText,
  statusClassName,
  transferred = 0,
  durationMs = 0,
  active = false,
  paused = false,
  isOut = true,
  peerPlatform,
  actions = [],
  onTogglePause,
  pauseToggleLabel,
  pauseToggleDisabled = false,
  className,
  onClick,
  draggable,
  onDragStart,
}: FileCardProps) {
  const t = useT()
  const isLarge = tier === 'large'
  const isDone = statusClassName === 'done'
  const percent =
    size > 0
      ? Math.min(100, Math.round((transferred / size) * 100))
      : 0
  const showProgress = (active || paused) && size > 0 && percent < 100
  const speed = useTransferSpeed(transferred, active)
  const speedText = active && percent < 100 ? formatSpeed(speed) : ''
  // 累计传输耗时：仅统计传输中的时段，暂停 / 完成的时长不计入
  const elapsedRef = useRef({ start: 0, total: 0 })
  const [elapsedMs, setElapsedMs] = useState(0)
  useEffect(() => {
    if (active) {
      if (!elapsedRef.current.start) elapsedRef.current.start = Date.now()
      const tick = () => {
        const record = elapsedRef.current
        setElapsedMs(record.total + Date.now() - record.start)
      }
      tick()
      const timer = window.setInterval(tick, 500)
      return () => window.clearInterval(timer)
    }
    const record = elapsedRef.current
    if (record.start) {
      record.total += Date.now() - record.start
      record.start = 0
      setElapsedMs(record.total)
    }
  }, [active])
  // 完成后优先使用后端持久化的总耗时，避免与本地计时重复累加
  const totalElapsedMs =
    isDone && durationMs > 0 ? durationMs : elapsedMs + (durationMs ?? 0)
  const elapsedText =
    totalElapsedMs > 0
      ? t('chat.elapsed', {
          d:
            totalElapsedMs < 1000
              ? t('format.seconds', { n: (totalElapsedMs / 1000).toFixed(2) })
              : formatDuration(Math.ceil(totalElapsedMs / 1000)),
        })
      : ''
  const remaining = Math.max(0, size - transferred)
  const etaSeconds = speed > 0 && remaining > 0 ? remaining / speed : 0
  const etaText =
    etaSeconds > 0
      ? etaSeconds < 60
        ? t('chat.etaSeconds', { n: Math.max(1, Math.ceil(etaSeconds)) })
        : etaSeconds < 3600
          ? t('chat.etaMinutes', { n: Math.max(1, Math.ceil(etaSeconds / 60)) })
          : etaSeconds < 86400
            ? t('chat.etaHours', { n: Math.ceil(etaSeconds / 3600) })
            : t('chat.etaDays', { n: Math.ceil(etaSeconds / 86400) })
      : ''
  const transferInfo = [
    paused ? t('chat.paused') : active && percent < 100 ? formatSpeedFixed(speed) : '',
    etaText,
    elapsedText,
  ]
    .filter(Boolean)
    .join(' · ')
  // 大文件不展示状态行，只保留底部操作栏
  const hasStatusLine = !isLarge && Boolean(statusText || speedText || etaText || elapsedText)
  const canToggleRing = isLarge && !isDone && Boolean(onTogglePause)
  // 环形进度主题色：传输中蓝、暂停黄、失败红、成功绿
  const ringState = isDone
    ? ' is-done'
    : statusClassName === 'failed'
      ? ' is-failed'
      : paused
        ? ' is-paused'
        : ''
  const ringContent = (
    <>
      <svg viewBox="0 0 44 44">
        <circle className="paper-ring-track" cx="22" cy="22" r="18" />
        <circle
          className={`paper-ring-value${ringState}`}
          cx="22"
          cy="22"
          r="18"
          style={{ strokeDashoffset: 113.1 * (1 - percent / 100) }}
        />
      </svg>
      <span className={`paper-ring-label${ringState}`}>
        {isDone ? (
          <Check size={16} strokeWidth={3} />
        ) : paused ? (
          <Play size={15} fill="currentColor" />
        ) : (
          `${percent}%`
        )}
      </span>
      {canToggleRing && (
        <span className={`paper-ring-hover${ringState}`} aria-hidden="true">
          {paused ? <Play size={15} fill="currentColor" /> : <Pause size={15} fill="currentColor" />}
        </span>
      )}
    </>
  )
  return (
    <div
      className={`file-card paper-file-card tier-${tier}${className ? ` ${className}` : ''}`}
      draggable={draggable}
      onDragStart={onDragStart}
      onClick={
        onClick
          ? (event) => {
              // 卡片内的按钮点击不触发整卡打开
              if ((event.target as HTMLElement).closest('button, a, input, textarea')) return
              onClick()
            }
          : undefined
      }
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onClick()
              }
            }
          : undefined
      }
    >
      <div className="paper-top">
        <div className="file-icon file-icon-mini">
          <FileTypeIcon fileName={fileName} size={18} />
        </div>
        <div className="file-main">
          <div className="file-name" title={fileName ?? ''}>
            {fileName ?? t('file.untitled')}
          </div>
          <div className="paper-meta">
            {fileExt(fileName)} · {formatSize(size)}
          </div>
        </div>
        {isLarge && (
          canToggleRing ? (
            <button
              type="button"
              className="paper-ring is-toggle"
              aria-label={pauseToggleLabel}
              title={pauseToggleLabel}
              disabled={pauseToggleDisabled}
              onClick={onTogglePause}
            >
              {ringContent}
            </button>
          ) : (
            <div className="paper-ring" aria-hidden="true">
              {ringContent}
            </div>
          )
        )}
      </div>
      <div className="paper-dash" />
      {isLarge ? (
        !isDone && (active || paused || elapsedText) && (
          <div className={`paper-foot paper-transfer-row${paused ? ' is-paused' : ''}`}>
            {(active || paused) && (
              <TransferFlow
                speed={speed}
                paused={paused}
                out={isOut}
                peerPlatform={peerPlatform}
              />
            )}
            <span className={`paper-transfer-info${paused ? ' is-paused' : ''}`}>
              {transferInfo}
            </span>
          </div>
        )
      ) : (
        <div className="paper-foot">
          {hasStatusLine && (
            <span className={`paper-status${statusClassName ? ` ${statusClassName}` : ''}`}>
              <span className="paper-status-text">
                {statusText}
                {speedText && (
                  <span className="paper-speed">
                    {statusText ? ' · ' : ''}
                    {speedText}
                  </span>
                )}
                {etaText && (
                  <span className="paper-eta">
                    {statusText || speedText ? ' · ' : ''}
                    {etaText}
                  </span>
                )}
                {elapsedText && (
                  <span className="paper-elapsed">
                    {statusText || speedText || etaText ? ' · ' : ''}
                    {elapsedText}
                  </span>
                )}
              </span>
            </span>
          )}
          {actions.length > 0 && (
            <div className="paper-actions">
              <FileActions actions={actions} />
            </div>
          )}
        </div>
      )}
      {isLarge && (actions.length > 0 || (isDone && elapsedText)) && (
        <div className="paper-bottom-actions">
          {isDone && elapsedText && <span className="paper-bottom-time">{elapsedText}</span>}
          {actions.length > 0 && (
            <FileActions className="file-actions file-actions-icons" actions={actions} />
          )}
        </div>
      )}
      {showProgress && (
        <div className="paper-progress">
          <span style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  )
}
