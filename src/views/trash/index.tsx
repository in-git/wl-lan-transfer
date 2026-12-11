import { useEffect, useState } from 'react'
import { File as FileIcon, MessageSquare, RotateCcw, Trash2 } from 'lucide-react'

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

export default function TrashView({ onChanged, onToast }: TrashViewProps) {
  const t = useT()
  const [items, setItems] = useState<TrashItem[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  useEffect(() => {
    let alive = true
    api
      .getTrashItems()
      .then((list) => {
        if (alive) setItems(list)
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  /** 列表标题：批量展示批次名或文件数量，文本取首个非空行，文件取文件名 */
  const itemTitle = (item: TrashItem) => {
    const first = item.messages[0]
    if (!first) return t('trash.untitledText')
    if (item.messages.length > 1) {
      return first.batchName?.trim() || t('chat.fileCount', { count: item.messages.length })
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

  /** 条目里的文件总大小，批量条目按整批累加 */
  const itemSize = (item: TrashItem) =>
    item.messages.reduce(
      (sum, message) => sum + (message.kind === 'file' ? (message.fileSize ?? 0) : 0),
      0,
    )

  const restore = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      await api.restoreTrashItems([id])
      setItems((prev) => prev.filter((item) => item.id !== id))
      onChanged()
      onToast(t('trash.restored'))
    } catch (err) {
      onToast(String(err))
    } finally {
      setBusy(false)
    }
  }

  /** 彻底删除单条：条目直接从回收站移除，不写回聊天记录 */
  const remove = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      await api.deleteTrashItems([id])
      setItems((prev) => prev.filter((item) => item.id !== id))
      onChanged()
      onToast(t('trash.deleted'))
    } catch (err) {
      onToast(String(err))
    } finally {
      setBusy(false)
    }
  }

  const clearAll = async () => {
    setConfirmOpen(false)
    if (busy || items.length === 0) return
    setBusy(true)
    try {
      await api.clearTrash()
      setItems([])
      onChanged()
      onToast(t('trash.cleared'))
    } catch (err) {
      onToast(String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="important-panel">
      <header className="important-header">
        <div className="important-title">
          <Trash2 size={18} />
          <span>{t('trash.title')}</span>
          <em>({items.length})</em>
        </div>
        <Button
          size="sm"
          variant="destructive"
          disabled={busy || items.length === 0}
          onClick={() => setConfirmOpen(true)}
        >
          <Trash2 size={14} />
          {t('trash.clear')}
        </Button>
      </header>

      <div className="important-list">
        {loading ? null : items.length === 0 ? (
          <div className="important-empty">
            <Trash2 size={44} strokeWidth={1.4} />
            <h3>{t('trash.empty')}</h3>
            <p>{t('trash.emptyHint')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {items.map((item) => {
              const title = itemTitle(item)
              const first = item.messages[0]
              const isFile = first?.kind === 'file'
              const size = itemSize(item)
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
                    <div className="truncate text-[13px] font-semibold text-foreground" title={title}>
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
                          onClick={() => void remove(item.id)}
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
    </section>
  )
}
