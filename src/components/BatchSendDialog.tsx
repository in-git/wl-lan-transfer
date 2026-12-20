import { useEffect, useRef, useState } from 'react'
import { Loader2, Pause, Play, RotateCcw, X } from 'lucide-react'
import { Button } from './ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { cn } from '../lib/utils'
import TransferFlow from './file/TransferFlow'
import { formatSize, formatSpeedFixed } from '../lib/format'
import { useTransferSpeed } from '../hooks/useTransferSpeed'
import { useTransferActionLock } from '../hooks/useTransferActionLock'
import { useT } from '../i18n'
import { useVirtualRange } from '../views/remote-explorer/useVirtualRange'
import type {
  BatchSendState,
  BatchSummary,
  Peer,
  UploadQueueGroup,
  UploadQueueSnapshot,
} from '../types'

const STATS_SYNC_MS = 200
const QUEUE_ROW_HEIGHT = 32

interface BatchStats {
  done: number
  failed: number
  missing: number
  transferred: number
  pending: number
  paused: number
  networkPaused: number
  settled: number
  known: number
  active: boolean
  finished: boolean
}

function computeBatchStats(batch: BatchSummary | undefined, state: BatchSendState): BatchStats {
  const total = batch?.total ?? state.total ?? 0
  const done = batch?.done ?? 0
  const failed = batch?.failed ?? 0
  const missing = (batch?.missing ?? 0) + (batch?.abandoned ?? 0)
  const canceled = batch?.canceled ?? 0
  const pending = batch?.pending ?? 0
  const paused = batch?.paused ?? 0
  // 网络暂停不是用户暂停，单独计数，避免一个在途文件掉线就把整批显示成“已暂停”
  const networkPaused = Math.max(
    batch?.networkPaused ?? 0,
    batch?.previewFiles.filter(
      (file) => file.status === 'paused' && file.pauseReason === 'network',
    ).length ?? 0,
  )
  // 丢失 / 放弃都是终态，和失败一起计入已结算，避免批次卡在“传输中”
  const settled = done + failed + missing + canceled
  return {
    done,
    failed,
    missing,
    transferred: batch?.transferred ?? 0,
    pending,
    paused,
    networkPaused,
    settled,
    known: total,
    active:
      Boolean(batch?.retrying) || total > settled + pending + paused + networkPaused,
    finished: !batch?.scanning && total > 0 && settled >= total && !batch?.retrying,
  }
}

interface BatchSendDialogProps {
  sessions: BatchSendState[]
  activeId?: string
  summaries: Record<string, BatchSummary>
  queue?: UploadQueueSnapshot
  peers?: Peer[]
  onSelect: (sessionId: string) => void
  onCancel: (sessionId: string) => void | Promise<void>
  onSetPaused: (batchId: string, paused: boolean) => void | Promise<void>
  onRetry: (batchId: string, peerId: string) => void | Promise<void>
  onClose: (sessionId: string) => void
}

function queueLabel(
  group: UploadQueueGroup | undefined,
  stats: BatchStats,
  t: (key: string, vars?: Record<string, string | number>) => string,
): string {
  if (stats.finished) {
    return stats.missing > 0
      ? t('ui.batchCompletedMissing', { count: stats.missing })
      : t('ui.batchCompleted')
  }
  if (group?.frozen) return t('ui.batchWaitingPeer')
  if (stats.paused > 0) return t('ui.batchPaused')
  if (group && group.running > 0) return t('ui.batchTransferringCount', { count: group.running })
  if (stats.networkPaused > 0) return t('ui.batchWaitingPeer')
  if (group && group.queued > 0 && group.running === 0)
    return t('ui.batchQueued', { count: group.queued })
  return t(stats.pending > 0 ? 'ui.batchWaitingPeer' : 'ui.batchTransferring')
}

function BatchProgressPanel({
  state,
  batch,
  group,
  peerPlatform,
  onCancel,
  onSetPaused,
  onRetry,
  onClose,
}: {
  state: BatchSendState
  batch?: BatchSummary
  group?: UploadQueueGroup
  peerPlatform?: string
  onCancel: () => void | Promise<void>
  onSetPaused: (batchId: string, paused: boolean) => void | Promise<void>
  onRetry: () => void | Promise<void>
  onClose: (sessionId: string) => void
}) {
  const t = useT()
  const { busy, run } = useTransferActionLock()
  const panelRef = useRef<HTMLDivElement>(null)
  const [busyAction, setBusyAction] = useState<'pause' | 'cancel' | 'close' | 'retry' | null>(null)
  // 点击暂停 / 继续后立即冻结界面，不等后端回执；后端状态追上后再交回摘要驱动
  const [pauseOverride, setPauseOverride] = useState<boolean | null>(null)
  const [heldProgress, setHeldProgress] = useState<{ done: number; transferred: number } | null>(null)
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
  const preparing = Boolean(state.preparing)
  const shownDone = heldProgress?.done ?? done
  const shownTransferred = heldProgress?.transferred ?? transferred
  const pendingCount = stats.pending
  const pausedCount = stats.paused
  const networkPausedCount = stats.networkPaused
  const knownAll = Boolean(batch) || Boolean(state.preparing)
  const unsettled = Math.max(0, total - stats.settled)
  const allPaused = unsettled > 0 && pausedCount + networkPausedCount >= unsettled
  const paused = pausedCount > 0
  const pausedUI = pauseOverride ?? allPaused
  // 准备阶段的"已扫描文件数"只用于上方计数，不能驱动传输进度条
  const percent = total > 0 ? Math.min(100, Math.round((shownDone / total) * 100)) : 0
  const queued = done + failed === 0 && known === total && pendingCount === total && total > 0
  // 网络暂停也允许一键继续；此时按钮显示“继续”但状态仍显示为“等待对方”
  const resumeAvailable = paused || networkPausedCount > 0
  const active = !pausedUI && stats.active
  const speed = useTransferSpeed(transferred, active)
  const finished = !state.preparing && stats.finished
  const waiting = !finished && !active && !queued && pendingCount > 0 && known === total
  const frozen = Boolean(group?.frozen)
  const frozenUI = queued || pausedUI || waiting || frozen

  useEffect(() => {
    if (pauseOverride === null) return
    const confirmed = pauseOverride ? allPaused : !allPaused && networkPausedCount === 0
    if (confirmed) setPauseOverride(null)
  }, [pauseOverride, allPaused, networkPausedCount])

  useEffect(() => {
    panelRef.current?.focus()
  }, [])

  const speedText = active && percent < 100 ? formatSpeedFixed(speed) : ''
  const canPause = Boolean(state.batchId) && !state.preparing && !finished
  const label = pauseOverride
    ? t(pauseOverride ? 'ui.batchPaused' : 'ui.batchTransferring')
    : queueLabel(group, stats, t)

  const startAction = (
    kind: 'pause' | 'cancel' | 'close' | 'retry',
    key: string,
    action: () => void | Promise<void>,
  ) => {
    if (busy) return
    setBusyAction(kind)
    void run(key, action).finally(() => setBusyAction(null))
  }

  return (
    <div
      className="flex w-[min(460px,100%)] flex-col items-center gap-3 text-center outline-none"
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-send-title"
      tabIndex={-1}
    >
      <div className="flex w-full justify-center text-primary [&_.is-paused]:text-warning [&_svg]:h-16 [&_svg]:w-[min(420px,100%)]">
        <TransferFlow speed={speed} paused={frozenUI} out peerPlatform={peerPlatform} />
      </div>
      <h2
        className="m-0 font-heading text-[19px] leading-[1.2] font-semibold text-foreground"
        id="batch-send-title"
      >
        {t('ui.batchTitle')}
      </h2>
      <p className="m-0 text-[13px] leading-[18px] text-label-3">
        {t('ui.batchSendTo', { name: state.peerName })}
        {' · '}
        {t('ui.batchFileCount', { count: total })}
      </p>
      <p className="m-0 text-xs text-warning">
        {state.preparing
          ? t('ui.batchPreparing')
          : batch?.scanning
            ? t('ui.batchScanning')
            : label}
      </p>
      <div
        className="flex items-baseline gap-0.5 font-mono text-[48px] leading-[1.05] font-semibold tabular-nums text-foreground"
        aria-live="polite"
      >
        {shownDone}
        <span className="text-[22px] font-medium text-label-3">/{total}</span>
      </div>
      <div
        className={cn(
          'h-1.5 w-full overflow-hidden rounded-full bg-fill-strong',
          frozenUI && '[&>span]:bg-warning',
        )}
      >
        <span
          className="block h-full rounded-[inherit] bg-primary transition-[width] duration-300 ease-linear"
          style={{ width: percent + '%' }}
        />
      </div>
      <div className="flex min-h-[18px] flex-wrap items-center justify-center gap-x-[14px] gap-y-1 font-mono text-xs leading-[18px] tabular-nums text-label-3">
        {!preparing && <span>{percent}%</span>}
        {knownAll && (
          <span>
            {formatSize(shownTransferred)} / {formatSize(totalBytes)}
          </span>
        )}
        {speedText && <span>{speedText}</span>}
        {failed > 0 && (
          <span className="text-destructive">{t('ui.batchFailedCount', { count: failed })}</span>
        )}
        {!pausedUI &&
          label !== t('ui.batchWaitingPeer') &&
          (queued || waiting || frozen || networkPausedCount > 0) && (
            <span className="font-sans text-warning">{t('ui.batchWaitingPeer')}</span>
          )}
        {(paused || pauseOverride === true) && !frozen && (
          <span className="font-sans text-warning">{t('ui.batchPaused')}</span>
        )}
      </div>
      <div className="mt-2 flex items-center justify-center gap-2">
        {!finished && (
          <Button
            variant="outline"
            className="h-8 min-w-24"
            disabled={!canPause || busy || busyAction !== null}
            loading={busyAction === 'pause'}
            onClick={() => {
              if (state.batchId) {
                const nextPaused = !resumeAvailable
                setPauseOverride(nextPaused)
                setHeldProgress(
                  nextPaused ? { done: stats.done, transferred: stats.transferred } : null,
                )
                startAction('pause', `pause:${state.sessionId}`, async () => {
                  try {
                    await onSetPaused(state.batchId!, nextPaused)
                  } catch (err) {
                    setPauseOverride(null)
                    setHeldProgress(null)
                    throw err
                  }
                })
              }
            }}
          >
            {resumeAvailable ? <Play size={14} /> : <Pause size={14} />}
            {t(resumeAvailable ? 'ui.batchResume' : 'ui.batchPause')}
          </Button>
        )}
        {finished && failed > 0 && (
          <Button
            variant="default"
            className="h-8 min-w-24 modal-primary-btn"
            disabled={busy || busyAction !== null}
            loading={busyAction === 'retry'}
            onClick={() =>
              startAction('retry', `retry:${state.sessionId}`, () => onRetry())
            }
          >
            <RotateCcw size={14} />
            {t('ui.batchRetry')}
          </Button>
        )}
        <Button
          variant={finished ? (failed > 0 ? 'outline' : 'default') : 'destructive'}
          className={cn(
            'h-8 min-w-24',
            finished && failed === 0 ? 'modal-primary-btn' : !finished ? 'modal-danger-btn' : '',
          )}
          disabled={busy || busyAction !== null}
          loading={busyAction === (finished ? 'close' : 'cancel')}
          onClick={() =>
            finished
              ? startAction('close', `close:${state.sessionId}`, () => onClose(state.sessionId))
              : startAction('cancel', `cancel:${state.sessionId}`, () => onCancel())
          }
        >
          {t(finished ? 'common.done' : 'common.cancel')}
        </Button>
      </div>
    </div>
  )
}

export default function BatchSendDialog({
  sessions,
  activeId,
  summaries,
  queue,
  peers,
  onSelect,
  onCancel,
  onSetPaused,
  onRetry,
  onClose,
}: BatchSendDialogProps) {
  const t = useT()
  const { busy, pending, run } = useTransferActionLock()
  const visible = sessions.filter((session) => !session.dismissed)
  const active = visible.find((session) => session.sessionId === activeId) ?? visible[0]
  const others = visible.filter((session) => session.sessionId !== active?.sessionId)
  const queueScrollRef = useRef<HTMLDivElement>(null)
  const { start: queueStart, end: queueEnd } = useVirtualRange(
    queueScrollRef,
    others.length,
    QUEUE_ROW_HEIGHT,
  )
  if (visible.length === 0) return null
  const group = queue?.groups.find((item) => item.batchId === active.batchId)
  const peerPlatform = peers?.find((peer) => peer.id === active.peerId)?.platform
  const activeSummary = active.batchId ? summaries[active.batchId] : undefined

  return (
    <div
      data-tauri-drag-region="deep"
      className="fixed inset-0 z-[90] flex items-center justify-center bg-[color-mix(in_srgb,var(--system-bg)_78%,transparent)] p-8 backdrop-blur-[20px] backdrop-saturate-[1.2]"
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="absolute top-3.5 right-3.5 inline-flex size-8 items-center justify-center rounded-full border! border-border! bg-card! text-muted-foreground! transition-colors duration-150 hover:bg-muted! hover:text-foreground! disabled:pointer-events-none disabled:opacity-50"
            aria-label={t('common.close')}
            disabled={busy}
            aria-busy={pending === `close:${active.sessionId}` || undefined}
            onClick={() =>
              void run(`close:${active.sessionId}`, () => onClose(active.sessionId))
            }
          >
            {pending === `close:${active.sessionId}` ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <X size={16} />
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="z-[100]">
          {t('common.close')}
        </TooltipContent>
      </Tooltip>
      <div className="flex max-h-full w-[min(460px,100%)] flex-col items-center gap-3">
        <BatchProgressPanel
          key={active.sessionId}
          state={active}
          batch={activeSummary}
          group={group}
          peerPlatform={peerPlatform}
          onCancel={() => onCancel(active.sessionId)}
          onSetPaused={onSetPaused}
          onRetry={() => {
            if (active.batchId) return onRetry(active.batchId, active.peerId)
          }}
          onClose={onClose}
        />
        {visible.length > 1 && (
          <div className="w-full overflow-hidden rounded-[12px] border border-border bg-card/80 p-2.5 text-left">
            <div className="mb-2 flex items-center justify-between text-xs text-label-3">
              <span>{t('ui.batchQueue', { count: visible.length })}</span>
              <span>
                {queue
                  ? t('ui.batchSlots', {
                      smallUsed: queue.smallUsed,
                      smallSlots: queue.smallSlots,
                      largeUsed: queue.largeUsed,
                      largeSlots: queue.largeSlots,
                    })
                  : ''}
              </span>
            </div>
            <div ref={queueScrollRef} className="max-h-[min(24vh,200px)] overflow-y-auto overscroll-contain">
              <div className="relative w-full" style={{ height: others.length * QUEUE_ROW_HEIGHT }}>
                {others.slice(queueStart, queueEnd).map((session, offset) => {
                  const index = queueStart + offset
                  const sessionGroup = queue?.groups.find((item) => item.batchId === session.batchId)
                  const summary = session.batchId ? summaries[session.batchId] : undefined
                  const batchStats = computeBatchStats(summary, session)
                  return (
                    <div
                      key={session.sessionId}
                      className="absolute inset-x-0 top-0 pb-1"
                      style={{
                        transform: `translateY(${index * QUEUE_ROW_HEIGHT}px)`,
                        height: QUEUE_ROW_HEIGHT,
                      }}
                    >
                      <div className="flex h-full items-center gap-2 rounded-[8px] px-2 text-xs hover:bg-muted">
                        <button
                          type="button"
                          className="min-w-0 flex-1 truncate text-left text-foreground disabled:pointer-events-none disabled:opacity-50"
                          disabled={busy}
                          aria-busy={pending === `select:${session.sessionId}` || undefined}
                          onClick={() =>
                            void run(`select:${session.sessionId}`, () => onSelect(session.sessionId))
                          }
                        >
                          {pending === `select:${session.sessionId}` && (
                            <Loader2 size={12} className="animate-spin" />
                          )}
                          {session.peerName + ' · ' + (summary?.done ?? 0) + '/' + (summary?.total ?? session.total ?? 0)}
                          <span className="ml-2 text-label-3">
                            {queueLabel(sessionGroup, batchStats, t)}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="inline-flex shrink-0 items-center gap-1 text-destructive disabled:pointer-events-none disabled:opacity-50"
                          disabled={busy}
                          aria-busy={pending === `cancel:${session.sessionId}` || undefined}
                          onClick={() => void run(`cancel:${session.sessionId}`, () => onCancel(session.sessionId))}
                        >
                          {pending === `cancel:${session.sessionId}` && <Loader2 size={12} className="animate-spin" />}
                          {t('common.cancel')}
                        </button>
                        <button
                          type="button"
                          className="shrink-0 text-label-3 disabled:pointer-events-none disabled:opacity-50"
                          disabled={busy}
                          aria-busy={pending === `close:${session.sessionId}` || undefined}
                          onClick={() =>
                            void run(`close:${session.sessionId}`, () => onClose(session.sessionId))
                          }
                        >
                          {pending === `close:${session.sessionId}` && (
                            <Loader2 size={12} className="animate-spin" />
                          )}
                          {t('common.close')}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
