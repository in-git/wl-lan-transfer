import type { ReactNode } from 'react'
import { AlertCircle, Check } from 'lucide-react'
import Avatar from '../../../components/Avatar'
import { formatElapsedMs, formatSize, formatTime } from '../../../lib/format'
import { useT } from '../../../i18n'
import type { BatchUploadMessage, ChatMessage } from '../../../types'

interface BulkSummaryCardProps {
  batch: BatchUploadMessage
  first: ChatMessage
  isOut: boolean
  displayName: string
  sizeTotal: number
  failed: number
  actions?: ReactNode
}

/** bulk 批次完成后的汇总卡片：总大小 / 总文件数量 / 失败数量 / 耗时 */
export default function BulkSummaryCard({
  batch,
  first,
  isOut,
  displayName,
  sizeTotal,
  failed,
  actions,
}: BulkSummaryCardProps) {
  const t = useT()
  const hasFailed = failed > 0
  const stats = [
    { label: t('chat.bulkTotalSize'), value: formatSize(sizeTotal) },
    { label: t('chat.bulkFileCount'), value: String(batch.total) },
    { label: t('chat.bulkElapsed'), value: formatElapsedMs(batch.elapsedMs) },
  ]
  const tone = hasFailed
    ? 'bg-[color-mix(in_srgb,var(--system-orange)_14%,transparent)] text-[var(--system-orange)]'
    : 'bg-[var(--accent-soft)] text-[var(--accent)]'
  return (
    <div className={`msg-row flex items-start gap-2 mb-4 animate-[spring-in_320ms_var(--spring)_both] ${isOut ? 'out flex-row-reverse' : 'in'}`}>
      <Avatar name={displayName} size={36} />
      <div className={`msg-body relative flex min-w-0 max-w-[min(560px,78%)] flex-col ${isOut ? 'items-end' : 'items-start'} is-bulk-summary`}>
        <div className={`msg-meta mx-1 mt-0 mb-1 text-[12px] text-muted-foreground${isOut ? ' text-right' : ''}`}>
          <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
          {displayName}
        </div>
        <div className="flex w-[320px] max-w-full flex-col gap-3 rounded-xl border border-[color:var(--separator)] bg-[var(--panel)] p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_4px_12px_rgba(0,0,0,0.03)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.3)]">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`inline-flex size-8 flex-none items-center justify-center rounded-full ${tone}`}
              aria-hidden="true"
            >
              {hasFailed ? <AlertCircle size={18} /> : <Check size={18} />}
            </span>
            <div className="min-w-0 flex-1">
              {batch.batchName?.trim() ? (
                <div className="truncate text-sm leading-5 font-semibold tracking-[-0.01em] text-[var(--label)]">
                  {batch.batchName}
                </div>
              ) : null}
            </div>
            <span
              className={`inline-flex h-[22px] flex-none items-center rounded-full px-2 text-[11px] leading-4 font-medium whitespace-nowrap ${tone}`}
            >
              {hasFailed
                ? t('chat.batchStateFailedCount', { count: failed })
                : t('chat.batchStateDone')}
            </span>
          </div>
          <div className="grid grid-cols-3 rounded-[10px] bg-[var(--fill)] px-3 py-2">
            {stats.map((item, index) => (
              <div
                key={item.label}
                className={`flex min-w-0 flex-col gap-0.5 ${
                  index > 0 ? 'border-l border-[color:var(--separator)] pl-3' : ''
                }`}
              >
                <span className="truncate font-[family-name:var(--font-mono)] text-sm leading-5 font-semibold tabular-nums text-[var(--label)]">
                  {item.value}
                </span>
                <span className="truncate text-[11px] leading-4 text-[var(--label-3)]">
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </div>
        {actions ? <div className="w-[320px] max-w-full">{actions}</div> : null}
      </div>
    </div>
  )
}
