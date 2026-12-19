import { useCallback, useEffect, useState, type ReactNode, type UIEvent } from 'react'
import { ChevronDown, Loader2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  focusDialogContent,
} from '../ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { useTransferActionLock } from '../../hooks/useTransferActionLock'
import type { ChatMessage } from '../../types'

interface FileGridDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  batchId: string
  initialFiles: ChatMessage[]
  total: number
  initialMissing?: Set<string>
  title: ReactNode
  description?: ReactNode
  pageSize?: number
  children: (visibleFiles: ChatMessage[], missing: Set<string>) => ReactNode
}

export default function FileGridDialog({
  open,
  onOpenChange,
  batchId,
  initialFiles,
  total,
  initialMissing,
  title,
  description,
  pageSize = 24,
  children,
}: FileGridDialogProps) {
  const t = useT()
  const { busy, pending, run } = useTransferActionLock()
  const loadMoreKey = `file-grid:${batchId || 'local'}:load-more`
  const [files, setFiles] = useState(initialFiles)
  const [missingPaths, setMissingPaths] = useState<Set<string>>(
    () => new Set(initialMissing ?? []),
  )
  const [totalCount, setTotalCount] = useState(total)
  const [loading, setLoading] = useState(false)

  // 每次打开同一批次时重置到摘要预览，后续按页拉取
  useEffect(() => {
    if (!open) return
    setFiles(initialFiles)
    setMissingPaths(new Set(initialMissing ?? []))
    setTotalCount(total)
    setLoading(false)
    // initialFiles/total 来自摘要，切换批次或重新打开时才需要重置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, batchId])

  // 无真实批次号（收藏页 / 聊天页连续单文件聚合）时只有内存列表，跟随父级更新
  useEffect(() => {
    if (!open || batchId) return
    setFiles(initialFiles)
    setTotalCount(initialFiles.length)
  }, [open, batchId, initialFiles])

  // 打开期间跟随同批次文件的实时状态：已加载的条目用最新数据覆盖，分页条目保留
  useEffect(() => {
    if (!open) return
    setFiles((prev) => {
      if (prev.length === 0) return initialFiles
      const live = new Map(initialFiles.map((file) => [file.id, file]))
      let changed = false
      const next = prev.map((file) => {
        const fresh = live.get(file.id)
        if (!fresh) return file
        if (
          fresh.status === file.status &&
          (fresh.transferred ?? 0) === (file.transferred ?? 0) &&
          (fresh.fileSize ?? 0) === (file.fileSize ?? 0)
        ) {
          return file
        }
        changed = true
        return { ...file, ...fresh }
      })
      return changed ? next : prev
    })
  }, [open, initialFiles])

  const loadMore = useCallback(async () => {
    // 无真实批次号（收藏页 / 连续单文件聚合）时只有内存列表，不做分页
    if (!batchId || loading || files.length >= totalCount) return
    setLoading(true)
    try {
      const page = await api.getBatchFilesPage(batchId, files.length, pageSize)
      setFiles((prev) => {
        const seen = new Set(prev.map((file) => file.id))
        return [...prev, ...page.files.filter((file) => !seen.has(file.id))]
      })
      setMissingPaths((prev) => {
        const next = new Set(prev)
        for (const meta of page.metas) {
          if (meta.path && !meta.exists) next.add(meta.path)
        }
        return next
      })
      setTotalCount(page.total)
    } catch {
      // 分页拉取失败时保留已加载文件，下次滚动可重试
    } finally {
      setLoading(false)
    }
  }, [batchId, files.length, loading, pageSize, totalCount])

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 120) return
    void run(loadMoreKey, () => loadMore())
  }

  const hasMore = Boolean(batchId) && files.length < totalCount
  const remaining = Math.max(0, totalCount - files.length)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="file-group-modal"
        tabIndex={-1}
        onOpenAutoFocus={focusDialogContent}
      >
        <div className="file-group-body">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          <div className="file-group-list grid" onScroll={handleScroll}>
            {children(files, missingPaths)}
            {hasMore && (
              <div className="file-group-load-more">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="file-group-load-more-btn"
                      disabled={busy || loading}
                      aria-busy={pending === loadMoreKey || undefined}
                      aria-label={t('chat.loadMore', { count: remaining })}
                      onClick={() => void run(loadMoreKey, () => loadMore())}
                    >
                      {pending === loadMoreKey ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <ChevronDown size={16} />
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {t('chat.loadMore', { count: remaining })}
                  </TooltipContent>
                </Tooltip>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
