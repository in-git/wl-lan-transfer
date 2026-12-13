import { useEffect, useRef, useState } from 'react'
import { Pause, Play, X } from 'lucide-react'
import { Button } from './ui/button'
import { cn } from '../lib/utils'
import TransferFlow from './file/TransferFlow'
import { formatSize, formatSpeedFixed } from '../lib/format'
import { useTransferSpeed } from '../hooks/useTransferSpeed'
import { useT } from '../i18n'
import type { BatchSendState, ChatMessage } from '../types'

/** 统计重算的最小间隔：进度每帧都在变，单趟 O(n) 扫描按此频率节流，上万文件不再逐帧全量重算 */
const STATS_SYNC_MS = 200

interface BatchStats {
  done: number
  failed: number
  transferred: number
  pending: number
  paused: number
  /** 断线自动暂停：对端上线后会自动续传 */
  networkPaused: number
  known: number
  active: boolean
  finished: boolean
}

/** 单趟遍历算出全部统计，替代此前每帧 7-8 趟 filter/reduce/map */
function computeBatchStats(
  files: { id: string; size: number }[],
  messages: ChatMessage[],
): BatchStats {
  const byId = new Map<string, ChatMessage>()
  for (const message of messages) byId.set(message.id, message)
  let done = 0
  let failed = 0
  let transferred = 0
  let pending = 0
  let paused = 0
  let networkPaused = 0
  let known = 0
  let active = false
  let finished = files.length > 0
  for (const file of files) {
    const message = byId.get(file.id)
    const status = message?.status
    if (!status) {
      finished = false
      continue
    }
    known += 1
    if (status === 'done') {
      done += 1
      transferred += message.fileSize ?? file.size
      continue
    }
    if (status === 'failed') {
      failed += 1
      finished = false
      continue
    }
    finished = false
    transferred += Math.min(message?.transferred ?? 0, message?.fileSize ?? file.size)
    if (status === 'pending') pending += 1
    else if (status === 'paused') {
      paused += 1
      if (message?.pauseReason === 'network') networkPaused += 1
    } else if (status === 'sending' || status === 'receiving') active = true
  }
  return { done, failed, transferred, pending, paused, networkPaused, known, active, finished }
}

interface BatchSendDialogProps {
  state: BatchSendState
  /** 该批文件所在会话的最新消息，用于读取实时进度 */
  messages: ChatMessage[]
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
  messages,
  peerPlatform,
  onCancel,
  onSetPaused,
  onClose,
}: BatchSendDialogProps) {
  const t = useT()
  const panelRef = useRef<HTMLDivElement>(null)

  // 统计按固定间隔重算：进度事件每帧都到，但没必要每帧都全量扫描上万条消息
  const [stats, setStats] = useState<BatchStats>(() =>
    computeBatchStats(state.files, messages),
  )
  const lastStatsAtRef = useRef(0)
  const statsTimerRef = useRef<number | null>(null)
  useEffect(() => {
    const recompute = () => {
      lastStatsAtRef.current = performance.now()
      setStats(computeBatchStats(state.files, messages))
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
  }, [state.files, messages])

  const total = state.total ?? state.files.length
  const totalBytes =
    state.totalBytes ?? state.files.reduce((sum, file) => sum + file.size, 0)
  const { done, failed, transferred, known } = stats
  const pendingCount = stats.pending
  const pausedCount = stats.paused
  // 从聊天卡片重新打开时文件快照可能只包含已加载的部分文件，字节总数不完整，
  // knownAll 只决定是否展示字节明细，进度统一按完成文件数计算
  const knownAll = Boolean(state.preparing) || state.files.length === total
  // 进度与聊天里的批次卡片保持同一口径：按已完成文件数计算，两处数值始终一致
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  // 对方离线时整批先进入待发队列，按暂停态展示，等上线后自动继续
  const queued = done + failed === 0 && known === total && pendingCount === total
  const paused = pausedCount > 0
  const active = stats.active
  const speed = useTransferSpeed(transferred, active)
  const finished = !state.preparing && total > 0 && state.files.length === total && stats.finished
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
              {stats.networkPaused > 0 ? t('chat.batchSendQueued') : t('chat.paused')}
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
