import { useEffect, useRef, useState } from 'react'
import { Pause, Play, X } from 'lucide-react'
import { Button } from './ui/button'
import { cn } from '../lib/utils'
import TransferFlow from './file/TransferFlow'
import { formatSize, formatSpeedFixed } from '../lib/format'
import { useTransferSpeed } from '../hooks/useTransferSpeed'
import { useT } from '../i18n'
import type { BatchSendState, BatchSummary } from '../types'

/** 统计重算的最小间隔：摘要更新频繁，按此频率节流，避免弹窗数字与进度条抖动 */
const STATS_SYNC_MS = 200

interface BatchStats {
  done: number
  failed: number
  transferred: number
  pending: number
  paused: number
  /** 是否存在断线自动暂停的文件 */
  networkPaused: boolean
  known: number
  active: boolean
  finished: boolean
}

/** 直接由后端批次摘要计算统计，不再扫描全量消息 */
function computeBatchStats(batch: BatchSummary | undefined, state: BatchSendState): BatchStats {
  const total = batch?.total ?? state.total ?? 0
  const done = batch?.done ?? 0
  const failed = batch?.failed ?? 0
  const canceled = batch?.canceled ?? 0
  const pending = batch?.pending ?? 0
  const paused = batch?.paused ?? 0
  const settled = done + failed + canceled
  return {
    done,
    failed,
    transferred: batch?.transferred ?? 0,
    pending,
    paused,
    networkPaused: Boolean(
      batch?.previewFiles.some(
        (file) => file.status === 'paused' && file.pauseReason === 'network',
      ),
    ),
    known: total,
    // 自动重传失败文件期间保持弹窗在传输态，等本轮重传结束再收尾
    active: Boolean(batch?.retrying) || total > settled + pending + paused,
    finished: total > 0 && settled >= total && !batch?.retrying,
  }
}

interface BatchSendDialogProps {
  state: BatchSendState
  /** 本批次的实时摘要，用于读取整批进度 */
  batch?: BatchSummary
  /** 对方平台，用于绘制电脑 / 手机 */
  peerPlatform?: string
  onCancel: () => void
  /** 整批暂停 / 继续发送：与聊天卡片共用同一后端指令，另一端同步 */
  onSetPaused: (batchId: string, paused: boolean) => void
  onClose: () => void
}

/** 一次发送大批量文件时先覆盖整个窗口展示准备 / 发送进度 */
export default function BatchSendDialog({
  state,
  batch,
  peerPlatform,
  onCancel,
  onSetPaused,
  onClose,
}: BatchSendDialogProps) {
  const t = useT()
  const panelRef = useRef<HTMLDivElement>(null)

  // 统计按固定间隔重算：摘要更新频繁，没必要每次都刷新弹窗
  const [stats, setStats] = useState<BatchStats>(() => computeBatchStats(batch, state))
  const lastStatsAtRef = useRef(0)
  const statsTimerRef = useRef<number | null>(null)
  useEffect(() => {
    const recompute = () => {
      lastStatsAtRef.current = performance.now()
      setStats(computeBatchStats(batch, state))
    }
    const since = performance.now() - lastStatsAtRef.current
    if (since >= STATS_SYNC_MS) {
      recompute()
      return
    }
    if (statsTimerRef.current === null) {
      statsTimerRef.current = window.setTimeout(() => {
        statsTimerRef.current = null
        recompute()
      }, STATS_SYNC_MS - since)
    }
    return () => {
      if (statsTimerRef.current !== null) {
        window.clearTimeout(statsTimerRef.current)
        statsTimerRef.current = null
      }
    }
  }, [batch, state])

  const total = batch?.total ?? state.total ?? 0
  const totalBytes = batch?.totalBytes ?? state.totalBytes ?? 0
  const { done, failed, transferred, known } = stats
  const pendingCount = stats.pending
  const pausedCount = stats.paused
  // 摘要由后端按整批统计，始终完整；准备阶段还没有摘要时只看总字节
  const knownAll = Boolean(batch) || Boolean(state.preparing)
  // 进度与聊天里的批次卡片保持同一口径：按已完成文件数计算，两处数值始终一致
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  // 对方离线时整批先进入待发队列，按暂停态展示，等上线后自动继续
  const queued = done + failed === 0 && known === total && pendingCount === total && total > 0
  const paused = pausedCount > 0
  const active = stats.active
  const speed = useTransferSpeed(transferred, active)
  const finished = !state.preparing && stats.finished
  // 有文件在等对方上线（部分已完成、其余排队）时冻结动画，避免停在那里仍像在传
  const waiting = !finished && !active && !queued && pendingCount > 0 && known === total
  const frozen = queued || paused || waiting

  useEffect(() => {
    panelRef.current?.focus()
  }, [])

  // 全部完成后短暂停留，让用户看到结束状态再关闭
  useEffect(() => {
    if (!finished) return
    const timer = window.setTimeout(onClose, 1200)
    return () => window.clearTimeout(timer)
  }, [finished, onClose])

  const speedText = active && percent < 100 ? formatSpeedFixed(speed) : ''
  // 准备阶段还没有批次号，暂停指令无从下发；全部完成后也不再提供暂停
  const canPause = Boolean(state.batchId) && !state.preparing && !finished

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[color-mix(in_srgb,var(--system-bg)_78%,transparent)] p-8 backdrop-blur-[20px] backdrop-saturate-[1.2]">
      <button
        type="button"
        className="absolute top-3.5 right-3.5 inline-flex size-8 items-center justify-center rounded-full border! border-border! bg-card! text-muted-foreground! transition-colors duration-150 hover:bg-muted! hover:text-foreground!"
        aria-label={t('common.close')}
        title={t('common.close')}
        onClick={onClose}
      >
        <X size={16} />
      </button>
      <div
        className="flex w-[min(460px,100%)] flex-col items-center gap-3 text-center outline-none"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-send-title"
        tabIndex={-1}
      >
        <div className="flex w-full justify-center text-primary [&_.is-paused]:text-warning [&_svg]:h-16 [&_svg]:w-[min(420px,100%)]">
          <TransferFlow speed={speed} paused={frozen} out peerPlatform={peerPlatform} />
        </div>
        <h2
          className="m-0 font-heading text-[19px] leading-[1.2] font-semibold text-foreground"
          id="batch-send-title"
        >
          {t('chat.batchSendTitle')}
        </h2>
        <p className="m-0 text-[13px] leading-[18px] text-label-3">
          {t('chat.batchSendTarget', { name: state.peerName })}
          {' · '}
          {t('chat.fileCount', { count: total })}
        </p>
        <div
          className="flex items-baseline gap-0.5 font-mono text-[48px] leading-[1.05] font-semibold tabular-nums text-foreground"
          aria-live="polite"
        >
          {done}
          <span className="text-[22px] font-medium text-label-3">/{total}</span>
        </div>
        <div
          className={cn(
            'h-1.5 w-full overflow-hidden rounded-full bg-fill-strong',
            (queued || waiting || paused) && '[&>span]:bg-warning',
          )}
        >
          <span
            className="block h-full rounded-[inherit] bg-primary transition-[width] duration-300 ease-linear"
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="flex min-h-[18px] flex-wrap items-center justify-center gap-x-[14px] gap-y-1 font-mono text-xs leading-[18px] tabular-nums text-label-3">
          <span>{percent}%</span>
          {knownAll && (
            <span>
              {formatSize(transferred)} / {formatSize(totalBytes)}
            </span>
          )}
          {speedText && <span>{speedText}</span>}
          {failed > 0 && (
            <span className="text-destructive">{t('chat.batchSendFailed', { count: failed })}</span>
          )}
          {(queued || waiting) && (
            <span className="font-sans text-warning">{t('chat.batchSendQueued')}</span>
          )}
          {paused && (
            <span className="font-sans text-warning">
              {stats.networkPaused ? t('chat.batchSendQueued') : t('chat.paused')}
            </span>
          )}
        </div>
        <div className="mt-2 flex items-center justify-center gap-2">
          <Button
            variant="outline"
            className="h-8 min-w-24"
            disabled={!canPause}
            onClick={() => {
              if (state.batchId) onSetPaused(state.batchId, !paused)
            }}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
            {paused ? t('chat.resumeSend') : t('chat.pauseSend')}
          </Button>
          <Button
            variant="destructive"
            className="h-8 min-w-24 modal-danger-btn"
            onClick={onCancel}
          >
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}
