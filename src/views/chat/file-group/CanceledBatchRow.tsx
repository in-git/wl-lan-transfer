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
      <div className="msg-row out">
        <Avatar name={displayName} size={36} />
        <div className="msg-body">
          <div className="msg-meta">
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
