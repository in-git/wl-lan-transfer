import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ChevronRight,
  Folder,
  HardDrive,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { Button } from './ui/button'
import { api } from '../lib/api'
import { useT } from '../i18n'
import type { RemoteAccessIncomingRequest, RemoteEntry } from '../types'

interface RemoteAccessRequestDialogProps {
  request: RemoteAccessIncomingRequest | null
  onSubmit: (requestId: string, approved: boolean, roots: string[]) => Promise<string | null>
}

const lowerPath = (value: string) => value.replace(/[\\/]+$/, '').toLowerCase()

const isUnder = (child: string, parent: string) => {
  const target = lowerPath(child)
  const base = lowerPath(parent)
  if (!target || !base || target === base) return false
  const separator = base.includes('/') && !base.includes('\\') ? '/' : '\\'
  const prefix = base.endsWith('/') || base.endsWith('\\') ? base : `${base}${separator}`
  return target.startsWith(prefix)
}

/** 共享方授权：树形选择要开放的文件夹 */
export function RemoteAccessRequestDialog({
  request,
  onSubmit,
}: RemoteAccessRequestDialogProps) {
  const t = useT()
  const [roots, setRoots] = useState<RemoteEntry[]>([])
  const [children, setChildren] = useState<Record<string, RemoteEntry[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [loadingPaths, setLoadingPaths] = useState<Set<string>>(new Set())
  const [loadingRoots, setLoadingRoots] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!request) return
    setRoots([])
    setChildren({})
    setExpanded(new Set())
    setSelected(new Set())
    setLoadingPaths(new Set())
    setSubmitting(false)
    setError('')
    setLoadingRoots(true)
    let disposed = false
    api
      .listLocalFolders(null)
      .then((list) => {
        if (!disposed) setRoots(list)
      })
      .catch((err) => {
        if (!disposed) setError(String(err))
      })
      .finally(() => {
        if (!disposed) setLoadingRoots(false)
      })
    return () => {
      disposed = true
    }
  }, [request?.requestId])

  const selectedList = useMemo(() => Array.from(selected), [selected])

  const hasSelectedAncestor = (path: string) =>
    selectedList.some((item) => isUnder(path, item))

  const hasSelectedDescendant = (path: string) =>
    selectedList.some((item) => isUnder(item, path))

  const toggleSelect = (entry: RemoteEntry) => {
    if (hasSelectedAncestor(entry.path)) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(entry.path)) {
        next.delete(entry.path)
        return next
      }
      for (const item of Array.from(next)) {
        if (isUnder(item, entry.path)) next.delete(item)
      }
      next.add(entry.path)
      return next
    })
  }

  const toggleExpand = (entry: RemoteEntry) => {
    if (!entry.isDir) return
    const open = expanded.has(entry.path)
    setExpanded((prev) => {
      const next = new Set(prev)
      if (open) next.delete(entry.path)
      else next.add(entry.path)
      return next
    })
    if (open || children[entry.path] || loadingPaths.has(entry.path)) return
    setLoadingPaths((prev) => new Set(prev).add(entry.path))
    api
      .listLocalFolders(entry.path)
      .then((list) => setChildren((prev) => ({ ...prev, [entry.path]: list })))
      .catch((err) => setError(String(err)))
      .finally(() => {
        setLoadingPaths((prev) => {
          const next = new Set(prev)
          next.delete(entry.path)
          return next
        })
      })
  }

  const submit = async (approved: boolean) => {
    if (!request || submitting) return
    setSubmitting(true)
    setError('')
    const message = await onSubmit(request.requestId, approved, approved ? selectedList : [])
    if (message) {
      setSubmitting(false)
      setError(message)
    }
  }

  // 发起方等待 30 秒后会撤销申请，这里同步超时按拒绝处理，避免弹窗长期悬挂
  useEffect(() => {
    if (!request) return
    const timer = window.setTimeout(() => void submit(false), 30_000)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.requestId])

  if (!request) return null

  const renderNode = (entry: RemoteEntry, depth: number): ReactNode => {
    const open = expanded.has(entry.path)
    const loading = loadingPaths.has(entry.path)
    const disabled = hasSelectedAncestor(entry.path)
    const checked = selected.has(entry.path) || disabled
    const partial = !checked && hasSelectedDescendant(entry.path)
    return (
      <div key={entry.path}>
        <div
          className="access-tree-row"
          style={{ paddingLeft: 8 + depth * 18 }}
          onClick={() => {
            if (!submitting) toggleSelect(entry)
          }}
        >
          <button
            type="button"
            className={`access-tree-arrow${open ? ' open' : ''}`}
            aria-label={open ? t('remoteAccess.collapse') : t('remoteAccess.expand')}
            onClick={(event) => {
              event.stopPropagation()
              toggleExpand(entry)
            }}
          >
            <ChevronRight size={14} />
          </button>
          <input
            type="checkbox"
            className="access-tree-check"
            checked={checked}
            disabled={disabled || submitting}
            ref={(element) => {
              if (element) element.indeterminate = partial
            }}
            onClick={(event) => event.stopPropagation()}
            onChange={() => toggleSelect(entry)}
          />
          {depth === 0 ? (
            <HardDrive size={15} className="access-tree-icon" />
          ) : (
            <Folder size={15} className="access-tree-icon" />
          )}
          <span className="access-tree-name">{entry.name}</span>
        </div>
        {open && loading && <div className="access-tree-hint">{t('remoteAccess.loading')}</div>}
        {open &&
          (children[entry.path] ?? []).map((child) => renderNode(child, depth + 1))}
        {open && !loading && children[entry.path]?.length === 0 && (
          <div className="access-tree-hint">{t('remoteAccess.noChildren')}</div>
        )}
      </div>
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void submit(false)
      }}
    >
      <DialogContent className="max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck size={16} />
            {request.reselect ? t('remoteAccess.reselectTitle') : t('remoteAccess.title')}
          </DialogTitle>
          <DialogDescription>
            {t(request.reselect ? 'remoteAccess.reselectDesc' : 'remoteAccess.desc', {
              name: request.fromName || t('app.peerDevice'),
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="access-warning">
          <ShieldAlert size={15} />
          <span>{t('remoteAccess.warning')}</span>
        </div>

        <div className="access-tree" role="tree" aria-label={t('remoteAccess.foldersAria')}>
          {loadingRoots && (
            <div className="access-tree-empty">
              <Loader2 size={16} className="spin" />
              {t('remoteAccess.loadingDisks')}
            </div>
          )}
          {!loadingRoots && roots.length === 0 && (
            <div className="access-tree-empty">{t('remoteAccess.noFolders')}</div>
          )}
          {roots.map((entry) => renderNode(entry, 0))}
        </div>

        {error && <div className="trust-dialog-error">{error}</div>}

        <DialogFooter>
          <Button
            variant="outline"
            className="settings-footer-btn"
            disabled={submitting}
            onClick={() => void submit(false)}
          >
            {t('common.reject')}
          </Button>
          <Button
            variant="default"
            className="settings-footer-btn modal-primary-btn"
            disabled={submitting || selectedList.length === 0}
            onClick={() => void submit(true)}
          >
            {submitting
              ? t('remoteAccess.processing')
              : selectedList.length
                ? t('remoteAccess.confirmCount', { count: selectedList.length })
                : t('remoteAccess.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
