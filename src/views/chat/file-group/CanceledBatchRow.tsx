import Avatar from '../../../components/Avatar'
import CardBusyOverlay from '../../../components/ui/card-busy-overlay'
import CanceledTransferCard from '../CanceledTransferCard'
import { formatTime } from '../../../lib/format'
import type { BatchUploadMessage, ChatMessage } from '../../../types'

interface CanceledBatchRowProps {
  batch: BatchUploadMessage
  first: ChatMessage
  displayName: string
  busy: boolean
  /** 正在删除 / 撤回：整张卡片显示 loading */
  deleting?: boolean
  onDelete: () => void | Promise<void>
}

export default function CanceledBatchRow({
  batch,
  first,
  displayName,
  busy,
  deleting = false,
  onDelete,
}: CanceledBatchRowProps) {
  return (
      <div className="msg-row flex items-start gap-2 mb-4 animate-[spring-in_320ms_var(--spring)_both] out flex-row-reverse">
        <Avatar name={displayName} size={36} />
        <div className="msg-body relative flex min-w-0 max-w-[min(560px,78%)] flex-col items-end">
          <div className="msg-meta mx-1 mt-0 mb-1 text-[12px] text-muted-foreground text-right">
            <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
            {displayName}
          </div>
          <CanceledTransferCard
            subtitle={batch.batchName?.trim() || undefined}
            busy={busy}
            onDelete={onDelete}
          />
          <CardBusyOverlay active={deleting} />
        </div>
      </div>
  )
}
