import { useState } from 'react'
import { Ban, Trash2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { useT } from '../../i18n'

interface CanceledTransferCardProps {
  /** 卡片副标题：批量上传显示批次名，单文件显示文件名 */
  subtitle?: string
  /** 删除回调：已取消的传输只剩删除可用 */
  onDelete: () => void | Promise<void>
  /** 删除进行中：禁用按钮，避免重复点击 */
  busy?: boolean
}

/** 传输已取消卡片：批量上传与单文件上传共用，收发双方表现一致，仅保留一个删除入口 */
export default function CanceledTransferCard({
  subtitle,
  onDelete,
  busy = false,
}: CanceledTransferCardProps) {
  const t = useT()
  const [deleting, setDeleting] = useState(false)
  const handleDelete = async () => {
    if (deleting || busy) return
    setDeleting(true)
    try {
      await onDelete()
    } finally {
      setDeleting(false)
    }
  }
  return (
    <div className="flex w-[320px] max-w-full flex-col gap-2 rounded-xl border border-[color:var(--separator)] bg-[var(--panel)] p-3">
      <div className="flex items-center gap-2">
        <span
          className="inline-flex size-8 flex-none items-center justify-center rounded-lg bg-[var(--fill)] text-[var(--accent)]"
          aria-hidden="true"
        >
          <Ban size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-[var(--label)]">{t('ui.canceled')}</div>
          {subtitle ? (
            <div className="text-xs text-[var(--label-2)]" title={subtitle}>
              {subtitle}
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon-sm"
              variant="destructive"
              aria-label={t('common.delete')}
              loading={deleting}
              disabled={busy}
              onClick={handleDelete}
            >
              <Trash2 size={14} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('common.delete')}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}
