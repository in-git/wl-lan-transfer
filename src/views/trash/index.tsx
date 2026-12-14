import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, File as FileIcon, MessageSquare, RotateCcw, Trash2 } from 'lucide-react'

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
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { formatSize, formatTime } from '../../lib/format'
import { isRichHtmlMessage, plainTextFromRichHtml } from '../../lib/richHtml'
import { api } from '../../lib/api'
import { cn } from '../../lib/utils'
import { useT } from '../../i18n'
import type { TrashItem } from '../../types'

interface TrashViewProps {
  /** 恢复 / 清理后通知外层刷新侧边栏计数 */
  onChanged: () => void
  onToast: (text: string) => void
}

/** 每页拉取的条目数 */
const PAGE_SIZE = 50

export default function TrashView({ onChanged, onToast }: TrashViewProps) {
  const t = useT()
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
    api
      .getTrashItems(0, PAGE_SIZE)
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
  }, [])

  /** 滚动到底部继续拉取下一页；失败保留已加载条目，可再次滚动重试 */
  const loadMore = useCallback(async () => {
    if (loadingMore || items.length >= total) return
    setLoadingMore(true)
    try {
      const page = await api.getTrashItems(items.length, PAGE_SIZE)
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
  }, [items.length, loadingMore, total])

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

  /** 彻底删除单条：条目直接从回收站移除，不写回聊天记录；勾选时连带删除接收的磁盘文件 */
  const remove = async () => {
    if (busy || !pendingDelete) return
    setBusy(true)
    try {
      await api.deleteTrashItems([pendingDelete.id], deleteFiles)
      setItems((prev) => prev.filter((item) => item.id !== pendingDelete.id))
      setTotal((prev) => Math.max(0, prev - 1))
      onChanged()
      onToast(t('trash.deleted'))
    } catch (err) {
      onToast(String(err))
    } finally {
      setBusy(false)
      setPendingDelete(null)
      setDeleteFiles(false)
    }
  }

  const clearAll = async () => {
    if (busy || total === 0) return
    setBusy(true)
    try {
      await api.clearTrash(clearDeleteFiles)
      setItems([])
      setTotal(0)
      onChanged()
      onToast(t('trash.cleared'))
    } catch (err) {
      onToast(String(err))
    } finally {
      setBusy(false)
      setConfirmOpen(false)
      setClearDeleteFiles(false)
    }
  }

  const clearTitle = pendingDelete ? itemTitle(pendingDelete) : ''
  /** 非文件类型条目没有对应磁盘文件，删除确认里不显示「是否彻底删除文件」 */
  const pendingIsFile = pendingDelete?.message?.kind === 'file'

  return (
    <section className="important-panel">
      <header className="important-header">
        <div className="important-title">
          <Trash2 size={18} />
          <span>{t('trash.title')}</span>
          <em>({total})</em>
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
              return (
                <div
                  className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 transition-colors duration-[120ms] hover:bg-muted"
                  key={item.id}
                >
                  <span
                    className={cn(
                      'inline-flex size-8 flex-none items-center justify-center rounded-md bg-primary/12 text-primary',
                      isFile && 'bg-muted text-muted-foreground',
                    )}
                  >
                    {isFile ? <FileIcon size={16} /> : <MessageSquare size={16} />}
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
                <button
                  type="button"
                  className="file-group-load-more-btn"
                  disabled={loadingMore}
                  aria-label={`加载更多（剩余 ${total - items.length} 条）`}
                  title={`加载更多（剩余 ${total - items.length} 条）`}
                  onClick={() => void loadMore()}
                >
                  <ChevronDown size={16} />
                </button>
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
              <span className="text-[13px] font-medium text-foreground">同时删除对应的接收文件</span>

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
            {pendingIsFile ? clearTitle : '确定删除吗？'}
          </p>
          {pendingIsFile && (
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-destructive"
                checked={deleteFiles}
                onChange={(event) => setDeleteFiles(event.target.checked)}
              />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-[11px] leading-normal text-muted-foreground">
                  是否彻底删除文件?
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
