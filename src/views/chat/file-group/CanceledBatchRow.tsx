import Avatar from '../../../components/Avatar'
import CanceledTransferCard from '../CanceledTransferCard'
import { formatTime } from '../../../lib/format'
import type { BatchUploadMessage, ChatMessage } from '../../../types'

interface CanceledBatchRowProps {
  batch: BatchUploadMessage
  first: ChatMessage
  displayName: string
  busy: boolean
  onDelete: () => void
}

export default function CanceledBatchRow({
  batch,
  first,
  displayName,
  busy,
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
        </div>
      </div>
  )
}
