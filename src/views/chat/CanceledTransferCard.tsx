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
    <div className="batch-receiving-card">
      <div className="batch-receiving-head">
        <span className="batch-receiving-anim" aria-hidden="true">
          <Ban size={18} />
        </span>
        <div className="batch-receiving-text">
          <div className="batch-receiving-title">{t('ui.canceled')}</div>
          {subtitle ? (
            <div className="batch-receiving-sub" title={subtitle}>
              {subtitle}
            </div>
          ) : null}
        </div>
      </div>
      <div className="batch-receiving-actions">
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
