import { useCallback, useEffect, useState } from 'react'
import {
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  Download,
  File as FileIcon,
  Folder,
  MessageSquare,
  RotateCcw,
  Send,
  Trash2,
} from 'lucide-react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { formatSize, formatTime } from '../../lib/format'
import { isRichHtmlMessage, plainTextFromRichHtml } from '../../lib/richHtml'
import { api } from '../../lib/api'
import { cn } from '../../lib/utils'
import { useT } from '../../i18n'
import TrashCleanupDock from '../../components/TrashCleanupDock'
import type { TrashCleanupEvent, TrashItem } from '../../types'

interface TrashViewProps {
  /** 恢复 / 清理后通知外层刷新侧边栏计数 */
  onChanged: () => void
  onToast: (text: string) => void
  /** 全局后台删除队列：状态常驻于应用外壳，离开回收站也不中断 */
  cleanupTasks: TrashCleanupEvent[]
  onCancelCleanup: (taskId: string) => void
}

/** 每页拉取的条目数 */
const PAGE_SIZE = 50

/** 列表排序方式：time 按删除时间倒序，size 按条目内文件总大小降序 */
type SortBy = 'time' | 'size'

/**
 * 条目的图标类别：
 * - folder：批量文件（整批删除后作为文件夹展示）
 * - sent：自己发出去的单文件
 * - received：别人发来的单文件
 * - message：文本/富文本消息
 */
type TrashIconKind = 'folder' | 'sent' | 'received' | 'message'

function iconKindOf(item: TrashItem): TrashIconKind {
  const first = item.message
  if (item.total > 1 && first?.kind === 'file') return 'folder'
  if (first?.kind === 'file') return first.direction === 'out' ? 'sent' : 'received'
  return 'message'
}

export default function TrashView({
  onChanged,
  onToast,
  cleanupTasks,
  onCancelCleanup,
}: TrashViewProps) {
  const t = useT()
  const [sortBy, setSortBy] = useState<SortBy>('time')
  const [items, setItems] = useState<TrashItem[]>([])
  /** 回收站条目总数：分页加载时与已加载条目数不同 */
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  /** 清空确认弹窗里「同时删除对应文件」勾选状态，默认不勾选 */
  const [clearDeleteFiles, setClearDeleteFiles] = useState(false)
  /** 待彻底删除的条目：点击条目删除按钮先弹确认 */
  const [pendingDelete, setPendingDelete] = useState<TrashItem | null>(null)
  /** 单条彻底删除时「同时删除对应文件」勾选状态，默认不勾选 */
  const [deleteFiles, setDeleteFiles] = useState(false)

  useEffect(() => {
    let alive = true
    setLoading(true)
    api
      .getTrashItems(0, PAGE_SIZE, sortBy)
      .then((page) => {
        if (!alive) return
        setItems(page.items)
        setTotal(page.total)
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [sortBy])

  /** 滚动到底部继续拉取下一页；失败保留已加载条目，可再次滚动重试 */
  const loadMore = useCallback(async () => {
    if (loadingMore || items.length >= total) return
    setLoadingMore(true)
    try {
      const page = await api.getTrashItems(items.length, PAGE_SIZE, sortBy)
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id))
        return [...prev, ...page.items.filter((item) => !seen.has(item.id))]
      })
      setTotal(page.total)
    } catch {
      // 分页拉取失败时保留已加载条目，下次滚动重试
    } finally {
      setLoadingMore(false)
    }
  }, [items.length, loadingMore, sortBy, total])

  const handleScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 120) return
    void loadMore()
  }

  /** 列表标题：批量展示批次名或文件数量，文本取首个非空行，文件取文件名 */
  const itemTitle = (item: TrashItem) => {
    const first = item.message
    if (item.total > 1) {
      return first.batchName?.trim() || t('chat.fileCount', { count: item.total })
    }
    if (first.kind === 'file') {
      return first.fileName?.trim() || t('trash.untitledFile')
    }
    const raw = first.text ?? ''
    const text = first.rich || isRichHtmlMessage(raw) ? plainTextFromRichHtml(raw) : raw
    const line = text
      .split('\n')
      .map((value) => value.trim())
      .find(Boolean)
    return line || t('trash.untitledText')
  }

  const restore = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      await api.restoreTrashItems([id])
      setItems((prev) => prev.filter((item) => item.id !== id))
      setTotal((prev) => Math.max(0, prev - 1))
      onChanged()
      onToast(t('trash.restored'))
    } catch (err) {
      onToast(String(err))
    } finally {
      setBusy(false)
    }
  }

  /**
   * 彻底删除单条：交互不等待后端回执。确认后立即乐观移出列表、关闭弹窗，
   * 用户可马上继续删下一条或离开回收站；磁盘文件由后端队列慢慢删。
   * 回执只用于刷新侧栏计数；若后端失败则回滚列表。
   */
  const remove = () => {
    if (!pendingDelete) return
    const target = pendingDelete
    const withFiles = deleteFiles
    setItems((prev) => prev.filter((item) => item.id !== target.id))
    setTotal((prev) => Math.max(0, prev - 1))
    setPendingDelete(null)
    setDeleteFiles(false)
    void api
      .deleteTrashItems([target.id], withFiles)
      .then(() => {
        onChanged()
        onToast(t('trash.deleteSuccess'))
      })
      .catch(() => {
        onToast(t('trash.deleteFailed'))
        // 后端拒绝时把条目放回列表，保持与回收站一致
        setItems((prev) => [target, ...prev])
        setTotal((prev) => prev + 1)
      })
  }

  const clearAll = () => {
    if (total === 0) return
    const withFiles = clearDeleteFiles
    const previous = items
    const previousTotal = total
    setItems([])
    setTotal(0)
    setConfirmOpen(false)
    setClearDeleteFiles(false)
    void api
      .clearTrash(withFiles)
      .then(() => {
        onChanged()
        onToast(t('trash.deleteSuccess'))
      })
      .catch(() => {
        onToast(t('trash.deleteFailed'))
        setItems(previous)
        setTotal(previousTotal)
      })
  }

  const clearTitle = pendingDelete ? itemTitle(pendingDelete) : ''
  const pendingIsFile = pendingDelete?.message?.kind === 'file'
  /** 只有「接收的文件」才有本机磁盘文件可删；自己发出去的文件原文件不在本机，不提供该选项（后端也只删 direction=in） */
  const pendingCanDeleteFile = pendingIsFile && pendingDelete?.message?.direction === 'in'

  return (
    <section className="important-panel">
      <header className="important-header">
        <div className="important-title">
          <Trash2 size={18} />
          <span>{t('trash.title')}</span>
          <em>({total})</em>
        </div>
        <div className="flex items-center gap-1.5">
          <TrashCleanupDock tasks={cleanupTasks} onCancel={onCancelCleanup} />
          <div className="inline-flex h-8 items-stretch overflow-hidden rounded-md border border-border">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={t('ui.toggleSort')}
                  className="flex w-7 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  onClick={() => setSortBy((prev) => (prev === 'time' ? 'size' : 'time'))}
                >
                  <ArrowDownWideNarrow size={15} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t(sortBy === 'time' ? 'ui.sortByTime' : 'ui.sortBySize')}
              </TooltipContent>
            </Tooltip>
            <span aria-hidden="true" className="my-1 w-px bg-border" />
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={t('ui.sortMode')}
                      className="flex w-5 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <ChevronDown size={12} />
                    </button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t('ui.sortMode')}</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setSortBy('time')}>
                  <span className="flex min-w-0 flex-1">{t('ui.sortTime')}</span>
                  {sortBy === 'time' ? <Check size={14} /> : null}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setSortBy('size')}>
                  <span className="flex min-w-0 flex-1">{t('ui.sortSize')}</span>
                  {sortBy === 'size' ? <Check size={14} /> : null}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('trash.clear')}
                disabled={busy || total === 0}
                onClick={() => setConfirmOpen(true)}
              >
                <Trash2 size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('trash.clear')}</TooltipContent>
          </Tooltip>
        </div>
      </header>

      <div className="important-list" onScroll={handleScroll}>
        {loading ? null : total === 0 ? (
          <div className="important-empty">
            <Trash2 size={44} strokeWidth={1.4} />
            <h3>{t('trash.empty')}</h3>
            <p>{t('trash.emptyHint')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {items.map((item) => {
              const title = itemTitle(item)
              const first = item.message
              const isFile = first?.kind === 'file'
              const size = item.totalSize
              const iconKind = iconKindOf(item)
              return (
                <div
                  className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 transition-colors duration-[120ms] hover:bg-muted"
                  key={item.id}
                >
                  <span
                    className={cn(
                      'inline-flex size-8 flex-none items-center justify-center rounded-md',
                      iconKind === 'folder' && 'bg-amber-500/12 text-amber-600',
                      iconKind === 'sent' && 'bg-primary/12 text-primary',
                      iconKind === 'received' && 'bg-emerald-500/12 text-emerald-600',
                      iconKind === 'message' && 'bg-muted text-muted-foreground',
                    )}
                    title={
                      iconKind === 'folder'
                        ? t('ui.iconBatch')
                        : iconKind === 'sent'
                          ? t('ui.iconSent')
                          : iconKind === 'received'
                            ? t('ui.iconReceived')
                            : t('ui.iconMessage')
                    }
                  >
                    {iconKind === 'folder' ? (
                      <Folder size={16} />
                    ) : iconKind === 'sent' ? (
                      <Send size={15} />
                    ) : iconKind === 'received' ? (
                      <Download size={15} />
                    ) : iconKind === 'message' ? (
                      <MessageSquare size={16} />
                    ) : (
                      <FileIcon size={16} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] text-foreground md:max-w-[220px]" title={title}>
                      {title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1 overflow-hidden whitespace-nowrap text-[11px] text-[color:var(--label-3)]">
                      <span>{first?.peerName || t('app.peerDevice')}</span>
                      <span aria-hidden="true">·</span>
                      <span>{t(`trash.source.${item.source}`)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTime(item.deletedAt)}</span>
                      {isFile && size > 0 ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatSize(size)}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-none items-center gap-1">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="text-muted-foreground! hover:bg-muted! hover:text-foreground!"
                          aria-label={t('trash.restore')}
                          disabled={busy}
                          onClick={() => void restore(item.id)}
                        >
                          <RotateCcw size={15} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="left">{t('trash.restore')}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="text-muted-foreground! hover:bg-destructive/12! hover:text-destructive!"
                          aria-label={t('trash.delete')}
                          disabled={busy}
                          onClick={() => {
                            setDeleteFiles(false)
                            setPendingDelete(item)
                          }}
                        >
                          <Trash2 size={15} />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="left">{t('trash.delete')}</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              )
            })}
            {items.length < total && (
              <div className="file-group-load-more">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="file-group-load-more-btn"
                      disabled={loadingMore}
                      aria-label={t('ui.loadMore', { count: total - items.length })}
                      onClick={() => void loadMore()}
                    >
                      <ChevronDown size={16} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {t('ui.loadMore', { count: total - items.length })}
                  </TooltipContent>
                </Tooltip>
              </div>
            )}
          </div>
        )}
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent aria-describedby={undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('trash.clearConfirmTitle')}</AlertDialogTitle>
          </AlertDialogHeader>
          <p className="m-0 text-[13px] leading-normal text-muted-foreground">
            {t('trash.clearConfirmDesc', { count: items.length })}
          </p>
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-destructive"
              checked={clearDeleteFiles}
              onChange={(event) => setClearDeleteFiles(event.target.checked)}
            />
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-[13px] font-medium text-foreground">
                {t('ui.alsoDeleteReceived')}
              </span>

            </span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="modal-danger-btn"
              onClick={() => void clearAll()}
            >
              {t('trash.clear')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingDelete(null)
            setDeleteFiles(false)
          }
        }}
      >
        <AlertDialogContent aria-describedby={undefined}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('trash.delete')}</AlertDialogTitle>
          </AlertDialogHeader>
          <p
            className="m-0 truncate text-[13px] leading-normal text-muted-foreground"
            title={pendingIsFile ? clearTitle : undefined}
          >
            {pendingIsFile ? clearTitle : t('ui.confirmDelete')}
          </p>
          {pendingCanDeleteFile && (
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-destructive"
                checked={deleteFiles}
                onChange={(event) => setDeleteFiles(event.target.checked)}
              />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-[11px] leading-normal text-muted-foreground">
                  {t('ui.confirmDeleteFile')}
                </span>
              </span>
            </label>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="modal-danger-btn"
              onClick={() => void remove()}
            >
              {t('trash.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
