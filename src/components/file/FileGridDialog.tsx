import { useEffect, useState, type ReactNode, type UIEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface FileGridDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  files: ChatMessage[]
  title: ReactNode
  description?: ReactNode
  pageSize?: number
  children: (visibleFiles: ChatMessage[]) => ReactNode
}

export default function FileGridDialog({
  open,
  onOpenChange,
  files,
  title,
  description,
  pageSize = 24,
  children,
}: FileGridDialogProps) {
  const t = useT()
  const [visibleCount, setVisibleCount] = useState(pageSize)

  // 打开时重置分页
  useEffect(() => {
    if (open) setVisibleCount(pageSize)
  }, [open, pageSize])

  // 滚动接近底部时自动加载下一批
  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 120) return
    setVisibleCount((count) =>
      count >= files.length ? count : Math.min(count + pageSize, files.length),
    )
  }

  const visibleFiles = files.slice(0, visibleCount)
  const hasMore = visibleCount < files.length

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="file-group-modal">
        <div className="file-group-body">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          <div className="file-group-list grid" onScroll={handleScroll}>
            {children(visibleFiles)}
            {hasMore && (
              <div className="file-group-load-more">
                <button
                  type="button"
                  className="file-group-load-more-btn"
                  aria-label={t('chat.loadMore', { count: files.length - visibleCount })}
                  title={t('chat.loadMore', { count: files.length - visibleCount })}
                  onClick={() =>
                    setVisibleCount((count) => Math.min(count + pageSize, files.length))
                  }
                >
                  <ChevronDown size={16} />
                </button>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
