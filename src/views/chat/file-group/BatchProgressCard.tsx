import { AlertCircle, Check, Loader2, Pause, Play, RotateCcw, X } from 'lucide-react'
import Avatar from '../../../components/Avatar'
import { Button } from '../../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip'
import { formatSize, formatTime } from '../../../lib/format'
import { useT } from '../../../i18n'
import type { BatchUploadMessage, ChatMessage } from '../../../types'
import type { BatchRecvState, FileGroupActionLock } from './types'

interface BatchProgressCardProps {
  batch: BatchUploadMessage
  first: ChatMessage
  isOut: boolean
  displayName: string
  peerOnline: boolean
  state: BatchRecvState
  doneFiles: number
  failed: number
  sizeTotal: number
  lock: FileGroupActionLock
  lockKey: (action: string) => string
  onOpenBatchProgress: (peerId: string, batchId: string, total: number) => void
  onSetReceiveBatchPaused: (batchId: string, peerId: string, paused: boolean) => void | Promise<void>
  onCancelReceiveBatch: (batchId: string, peerId: string) => void | Promise<void>
  onSetSendBatchPaused: (batchId: string, paused: boolean) => void | Promise<void>
  onCancelSendBatch: (batchId: string, peerId: string) => void | Promise<void>
  onRetryBatch: (batchId: string, peerId: string, direction: 'in' | 'out') => void | Promise<void>
}

export default function BatchProgressCard({
  batch,
  first,
  isOut,
  displayName,
  peerOnline,
  state,
  doneFiles,
  failed,
  sizeTotal,
  lock,
  lockKey,
  onOpenBatchProgress,
  onSetReceiveBatchPaused,
  onCancelReceiveBatch,
  onSetSendBatchPaused,
  onCancelSendBatch,
  onRetryBatch,
}: BatchProgressCardProps) {
  const t = useT()
  const { busy, pending, run } = lock
  const batchRecvState = state

    const percent =
      batch.total > 0 ? Math.min(100, Math.round((doneFiles / batch.total) * 100)) : 0
    // 全失败用红色，部分失败用橙黄色区分
    const batchStatePartial = batchRecvState === 'partial'
    const batchStateError = batchRecvState === 'failed'
    const batchStateText: Record<BatchRecvState, string> = {
      waiting: t('chat.batchStateWaiting'),
      receiving: t('chat.batchReceivingTitle'),
      paused: t('chat.batchStatePaused'),
      partial: t('chat.batchStateFailedCount', { count: failed }),
      failed: t('chat.batchStateFailed'),
      done: t('chat.batchStateDone'),
    }
    const pauseLabel = isOut ? t('chat.pauseSend') : t('chat.batchPause')
    const resumeLabel = isOut ? t('chat.resumeSend') : t('chat.batchResume')
    const cancelLabel = isOut ? t('chat.cancelSend') : t('chat.batchCancelReceive')
    return (
      <>
      <div className={`msg-row flex items-start gap-2 mb-4 animate-[spring-in_320ms_var(--spring)_both] ${isOut ? 'out flex-row-reverse' : 'in'}`}>
        <Avatar name={displayName} size={36} />
        <div className={`msg-body relative flex min-w-0 max-w-[min(560px,78%)] flex-col ${isOut ? 'items-end' : 'items-start'}`}>
          <div className={`msg-meta mx-1 mt-0 mb-1 text-[12px] text-muted-foreground${isOut ? ' text-right' : ''}`}>
            <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
            {displayName}
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <div
                className={`flex w-[320px] max-w-full flex-col gap-2 rounded-xl border border-[color:var(--separator)] bg-[var(--panel)] p-3${isOut ? ' cursor-pointer transition-[border-color] duration-150 hover:border-[color:var(--accent)]' : ''}`}
                role={isOut ? 'button' : undefined}
                tabIndex={isOut ? 0 : undefined}
                aria-disabled={isOut && busy ? true : undefined}
            onClick={
              isOut
                ? () => {
                    if (busy) return
                    onOpenBatchProgress(first.peerId, batch.batchId, batch.total)
                  }
                : undefined
            }
            onKeyDown={
              isOut
                ? (event) => {
                    if (busy) return
                    if (event.target !== event.currentTarget) return
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    onOpenBatchProgress(first.peerId, batch.batchId, batch.total)
                  }
                : undefined
            }
          >
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex size-8 flex-none items-center justify-center rounded-lg bg-[var(--fill)] ${
                  batchStateError
                    ? 'text-[var(--red)]'
                    : batchStatePartial
                      ? 'text-[var(--system-orange)]'
                      : 'text-[var(--accent)]'
                }`}
                aria-hidden="true"
              >
                {batchRecvState === 'receiving' || batchRecvState === 'waiting' ? (
                  <Loader2 size={18} className="spin" />
                ) : batchRecvState === 'paused' ? (
                  <Pause size={18} />
                ) : batchRecvState === 'done' ? (
                  <Check size={18} />
                ) : (
                  <AlertCircle size={18} />
                )}
              </span>
              <div className="min-w-0 flex-1">
                {batch.batchName?.trim() ? (
                  <div className="truncate text-[13px] font-semibold text-[var(--label)]">{batch.batchName}</div>
                ) : null}
                <div className={`text-xs ${batchStatePartial ? 'text-[var(--system-orange)]' : 'text-[var(--label-2)]'}`}>{batchStateText[batchRecvState]}</div>
              </div>
              {batchRecvState !== 'done' && (
                <div
                  className="flex flex-none items-center gap-2"
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest('button')) {
                      event.stopPropagation()
                    }
                  }}
                >
                  {batchRecvState === 'paused' ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={resumeLabel}
                          disabled={busy || !peerOnline}
                          loading={pending === lockKey('pause')}
                          onClick={() =>
                            void run(lockKey('pause'), () =>
                              isOut
                                ? onSetSendBatchPaused(batch.batchId, false)
                                : onSetReceiveBatchPaused(batch.batchId, first.peerId, false),
                            )
                          }
                        >
                          <Play size={14} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">{resumeLabel}</TooltipContent>
                    </Tooltip>
                  ) : batchRecvState === 'receiving' || batchRecvState === 'waiting' ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={pauseLabel}
                          disabled={busy || !peerOnline}
                          loading={pending === lockKey('pause')}
                          onClick={() =>
                            void run(lockKey('pause'), () =>
                              isOut
                                ? onSetSendBatchPaused(batch.batchId, true)
                                : onSetReceiveBatchPaused(batch.batchId, first.peerId, true),
                            )
                          }
                        >
                          <Pause size={14} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">{pauseLabel}</TooltipContent>
                    </Tooltip>
                  ) : null}
                  {(batchRecvState === 'partial' || batchRecvState === 'failed') && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t('chat.batchRetryFailed')}
                          disabled={busy || !peerOnline}
                          loading={pending === lockKey('retry')}
                          onClick={() =>
                            void run(lockKey('retry'), () =>
                              onRetryBatch(batch.batchId, first.peerId, isOut ? 'out' : 'in'),
                            )
                          }
                        >
                          <RotateCcw size={14} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">{t('chat.batchRetryFailed')}</TooltipContent>
                    </Tooltip>
                  )}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant="destructive"
                        aria-label={cancelLabel}
                        disabled={busy}
                        loading={pending === lockKey('cancel')}
                        onClick={() =>
                          void run(lockKey('cancel'), () =>
                            isOut
                              ? onCancelSendBatch(batch.batchId, first.peerId)
                              : onCancelReceiveBatch(batch.batchId, first.peerId),
                          )
                        }
                      >
                        <X size={14} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">{cancelLabel}</TooltipContent>
                  </Tooltip>
                </div>
              )}
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-[var(--fill)]">
              <span
                className={`block h-full rounded-full transition-[width] duration-200 ease-out ${
                  batchStateError
                    ? 'bg-[var(--red)]'
                    : batchStatePartial
                      ? 'bg-[var(--system-orange)]'
                      : 'bg-[var(--accent)]'
                }`}
                style={{ width: `${percent}%` }}
              />
            </div>
            <div className="flex justify-between font-[family-name:var(--font-mono)] text-xs text-[var(--label-2)]">
              <span>
                {doneFiles} / {batch.total}
                {sizeTotal > 0 && <> · {formatSize(sizeTotal)}</>}
              </span>
              <span>{percent}%</span>
            </div>
          </div>
            </TooltipTrigger>
            {isOut && <TooltipContent>{t('chat.batchViewProgress')}</TooltipContent>}
          </Tooltip>
        </div>
      </div>
      </>
  )
}
