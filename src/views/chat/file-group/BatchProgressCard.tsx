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
      <div className={`msg-row ${isOut ? 'out' : 'in'}`}>
        <Avatar name={displayName} size={36} />
        <div className="msg-body">
          <div className="msg-meta">
            <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
            {displayName}
          </div>
          <div
            className={`batch-receiving-card${isOut ? ' is-clickable' : ''}`}
            role={isOut ? 'button' : undefined}
            tabIndex={isOut ? 0 : undefined}
            title={isOut ? t('chat.batchViewProgress') : undefined}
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
            <div className="batch-receiving-head">
              <span
                className={`batch-receiving-anim${batchStateError ? ' is-error' : batchStatePartial ? ' is-partial' : ''}`}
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
              <div className="batch-receiving-text">
                <div className={`batch-receiving-title${batchStatePartial ? ' is-partial' : ''}`}>{batchStateText[batchRecvState]}</div>
                {batch.batchName?.trim() ? (
                  <div className="batch-receiving-sub">{batch.batchName}</div>
                ) : null}
              </div>
            </div>
            <div className={`batch-receiving-track${batchStateError ? ' is-error' : batchStatePartial ? ' is-partial' : ''}`}>
              <span style={{ width: `${percent}%` }} />
            </div>
            <div className="batch-receiving-meta">
              <span>
                {doneFiles} / {batch.total}
              </span>
              {sizeTotal > 0 && <span>{formatSize(sizeTotal)}</span>}
              <span>{percent}%</span>
            </div>
            {batchRecvState !== 'done' && (
              <div
                className="batch-receiving-actions"
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest('button')) {
                    event.stopPropagation()
                  }
                }}
              >
                {(batchRecvState === 'receiving' ||
                  batchRecvState === 'waiting') && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={pauseLabel}
                        disabled={busy}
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
                )}
                {batchRecvState === 'paused' && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={resumeLabel}
                        disabled={busy}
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
                )}
                {(batchRecvState === 'partial' || batchRecvState === 'failed') && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t('chat.batchRetryFailed')}
                        disabled={busy}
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
                      className="batch-receiving-cancel"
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
        </div>
      </div>
      </>
  )
}
