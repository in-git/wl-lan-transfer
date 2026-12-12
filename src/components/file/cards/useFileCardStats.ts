import { useEffect, useRef, useState } from 'react'
import { formatDuration, formatSize, formatSpeed, formatSpeedFixed } from '../../../lib/format'
import { useTransferSpeed } from '../../../hooks/useTransferSpeed'
import { useT } from '../../../i18n'

interface FileCardStatsOptions {
  size: number
  transferred: number
  durationMs: number
  active: boolean
  paused: boolean
  offlinePaused: boolean
  status?: string
}

/** 三档卡片共用的进度、速度、剩余时间与耗时计算 */
export function useFileCardStats({
  size,
  transferred,
  durationMs,
  active,
  paused,
  offlinePaused,
  status,
}: FileCardStatsOptions) {
  const t = useT()
  const isDone = status === 'done'
  const isCanceled = status === 'canceled'
  const percent =
    size > 0
      ? Math.min(100, Math.round((transferred / size) * 100))
      : 0
  // 对方离线时按暂停态展示，圆环不再反映传输进度
  const pausedView = paused || offlinePaused
  const showProgress =
    (active || paused) && size > 0 && percent < 100 && !offlinePaused
  const speed = useTransferSpeed(transferred, active && !offlinePaused)
  const speedText = active && !offlinePaused && percent < 100 ? formatSpeed(speed) : ''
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
    paused
      ? offlinePaused
        ? t('chat.paused')
        : `${t('chat.paused')} · ${formatSize(transferred)} / ${formatSize(size)}`
      : active && !offlinePaused && percent < 100
        ? formatSpeedFixed(speed)
        : '',
    etaText,
    elapsedText,
  ]
    .filter(Boolean)
    .join(' · ')
  // 大文件底部操作栏：完成态显示总耗时，其余显示速度 / 剩余时间
  const bottomText = isDone ? elapsedText : transferInfo

  return {
    isDone,
    isCanceled,
    percent,
    pausedView,
    showProgress,
    speed,
    speedText,
    etaText,
    elapsedText,
    bottomText,
  }
}
