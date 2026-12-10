import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '../ui/button'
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
  const scrollRef = useRef<HTMLDivElement>(null)

  // 打开时重置分页，滚动接近底部时自动加载下一批
  useEffect(() => {
    if (!open) return
    setVisibleCount(pageSize)
    const el = scrollRef.current
    if (!el) return
    const onScroll = () => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 160) {
        setVisibleCount((count) =>
          count >= files.length ? count : Math.min(count + pageSize, files.length),
        )
      }
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [open, files.length, pageSize])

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
          <div className="file-group-list grid" ref={scrollRef}>
            {children(visibleFiles)}
            {hasMore && (
              <div className="file-group-load-more">
                <Button
                  variant="ghost"
                  onClick={() =>
                    setVisibleCount((count) => Math.min(count + pageSize, files.length))
                  }
                >
                  {t('chat.loadMore', { count: files.length - visibleCount })}
                </Button>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
