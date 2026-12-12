import { useEffect, useMemo, useRef } from 'react'
import { X } from 'lucide-react'
import { Button } from './ui/button'
import { cn } from '../lib/utils'
import TransferFlow from './file/TransferFlow'
import { formatSize, formatSpeedFixed } from '../lib/format'
import { useTransferSpeed } from '../hooks/useTransferSpeed'
import type { SuperBatchSendState, ChatMessage } from '../types'

/** 已结束的状态：弹窗据此自动收尾 */
const FINISHED_STATUS = new Set(['done', 'failed'])

interface SuperBatchSendDialogProps {
  state: SuperBatchSendState
  /** 该批文件所在会话的最新消息，用于读取实时进度 */
  messages: ChatMessage[]
  /** 对方平台，用于绘制电脑 / 手机 */
  peerPlatform?: string
  onCancel: () => void
  onClose: () => void
  /** 一键重传全部失败的文件 */
  onRetryFailed: () => void
}

/** 超级批量上传（>1000 个文件）的全屏进度弹窗：独立于普通批量上传弹窗 */
export default function SuperBatchSendDialog({
  state,
  messages,
  peerPlatform,
  onCancel,
  onClose,
  onRetryFailed,
}: SuperBatchSendDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  // 只保留已创建文件的消息，避免每条进度事件都遍历并缓存整个会话
  const byId = useMemo(() => {
    const wanted = new Set(state.files.map((file) => file.id))
    const map = new Map<string, ChatMessage>()
    for (const message of messages) {
      if (wanted.has(message.id)) map.set(message.id, message)
    }
    return map
  }, [messages, state.files])

  const total = state.total
  const totalBytes = state.totalBytes
  const done = state.files.filter((file) => byId.get(file.id)?.status === 'done').length
  const failed = state.files.filter((file) => byId.get(file.id)?.status === 'failed').length
  const transferred = state.files.reduce((sum, file) => {
    const message = byId.get(file.id)
    if (!message) return sum
    if (message.status === 'done') return sum + (message.fileSize ?? file.size)
    return sum + Math.min(message.transferred ?? 0, message.fileSize ?? file.size)
  }, 0)
  // 进度按总字节加权，大文件不会让进度条长时间停在原地
  const percent =
    totalBytes > 0
      ? Math.min(100, Math.round((transferred / totalBytes) * 100))
      : total > 0
        ? Math.round((done / total) * 100)
        : 0
  const statuses = state.files.map((file) => byId.get(file.id)?.status)
  const pendingCount = statuses.filter((status) => status === 'pending').length
  const known = statuses.filter(Boolean).length
  const queued = done + failed === 0 && known === state.files.length && pendingCount > 0
  const active = statuses.some((status) => status === 'sending' || status === 'receiving')
  const speed = useTransferSpeed(transferred, active)
  const finished = total > 0 && state.files.length === total && state.files.every((file) => {
    const status = byId.get(file.id)?.status
    return Boolean(status && FINISHED_STATUS.has(status))
  })
  const waiting = !finished && !active && !queued && pendingCount > 0 && known === state.files.length
  const frozen = queued || waiting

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

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[color-mix(in_srgb,var(--system-bg)_78%,transparent)] p-8 backdrop-blur-[20px] backdrop-saturate-[1.2]">
      <button
        type="button"
        className="absolute top-3.5 right-3.5 inline-flex size-8 items-center justify-center rounded-full border! border-border! bg-card! text-muted-foreground! transition-colors duration-150 hover:bg-muted! hover:text-foreground!"
        aria-label="关闭"
        title="关闭"
        onClick={onClose}
      >
        <X size={16} />
      </button>
      <div
        className="flex w-[min(460px,100%)] flex-col items-center gap-3 text-center outline-none"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="large-batch-send-title"
        tabIndex={-1}
      >
        <div className="flex w-full justify-center text-primary [&_.is-paused]:text-warning [&_svg]:h-16 [&_svg]:w-[min(420px,100%)]">
          <TransferFlow speed={speed} paused={frozen} out peerPlatform={peerPlatform} />
        </div>
        <h2
          className="m-0 font-heading text-[19px] leading-[1.2] font-semibold text-foreground"
          id="large-batch-send-title"
        >
          超级批量传输
        </h2>
        <p className="m-0 text-[13px] leading-[18px] text-label-3">
          发送给 {state.peerName} · 共 {total} 个文件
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
            (queued || waiting) && '[&>span]:bg-warning',
          )}
        >
          <span
            className="block h-full rounded-[inherit] bg-primary transition-[width] duration-300 ease-linear"
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="flex min-h-[18px] flex-wrap items-center justify-center gap-x-[14px] gap-y-1 font-mono text-xs leading-[18px] tabular-nums text-label-3">
          <span>{percent}%</span>
          <span>
            {formatSize(transferred)} / {formatSize(totalBytes)}
          </span>
          {speedText && <span>{speedText}</span>}
          {failed > 0 && <span className="text-destructive">{failed} 个失败</span>}
          {(queued || waiting) && <span className="font-sans text-warning">等待对方上线</span>}
        </div>
        {failed > 0 && (
          <Button variant="outline" className="h-8 min-w-24" onClick={onRetryFailed}>
            重传全部失败
          </Button>
        )}
        <Button
          variant="destructive"
          className="mt-2 h-8 min-w-24 modal-danger-btn"
          onClick={onCancel}
        >
          取消
        </Button>
      </div>
    </div>
  )
}
