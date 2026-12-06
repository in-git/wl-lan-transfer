import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUp,
  ChevronRight,
  Download,
  File,
  Folder,
  FolderSearch,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { Button } from './ui/button'
import { formatSize } from '../lib/format'
import type { RemoteEntry, RemoteListing } from '../types'

interface RemoteFilesDialogProps {
  peerId: string
  peerName: string
  roots: string[]
  onList: (peerId: string, path: string) => Promise<RemoteListing>
  onDownload: (peerId: string, path: string) => Promise<string | null>
  onClose: () => void
  onStop: () => void
}

interface Crumb {
  name: string
  path: string
}

const rootName = (path: string) =>
  path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path

const formatDate = (value: number) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

const typeLabel = (entry: RemoteEntry) => {
  if (entry.isDir) return '文件夹'
  const dot = entry.name.lastIndexOf('.')
  if (dot <= 0 || dot === entry.name.length - 1) return '文件'
  return `${entry.name.slice(dot + 1).toUpperCase()} 文件`
}

/** 控制方以资源管理器结构浏览对方授权目录并下载文件 */
export function RemoteFilesDialog({
  peerId,
  peerName,
  roots,
  onList,
  onDownload,
  onClose,
  onStop,
}: RemoteFilesDialogProps) {
  const [rootNodes, setRootNodes] = useState<RemoteEntry[]>(() =>
    roots.map((path) => ({
      name: rootName(path),
      path,
      isDir: true,
      size: 0,
      modified: 0,
    })),
  )
  const [treeChildren, setTreeChildren] = useState<Record<string, RemoteEntry[]>>({})
  const [treeExpanded, setTreeExpanded] = useState<Set<string>>(new Set())
  const [treeLoading, setTreeLoading] = useState<Set<string>>(new Set())
  const [crumbs, setCrumbs] = useState<Crumb[]>([{ name: '已授权文件夹', path: '' }])
  const [currentPath, setCurrentPath] = useState('')
  const [entries, setEntries] = useState<RemoteEntry[]>([])
  const [selectedPath, setSelectedPath] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState<Set<string>>(new Set())
  const listingCache = useRef<Record<string, RemoteEntry[]>>({})

  const fetchListing = async (path: string) => {
    const cached = listingCache.current[path]
    if (cached) return cached
    const listing = await onList(peerId, path)
    listingCache.current[path] = listing.entries
    return listing.entries
  }

  const loadPath = async (path: string) => {
    setCurrentPath(path)
    setSelectedPath('')
    setLoading(true)
    setError('')
    try {
      const list = await fetchListing(path)
      setEntries(list)
      if (path === '') setRootNodes(list)
    } catch (err) {
      setEntries([])
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadPath('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const refresh = () => {
    delete listingCache.current[currentPath]
    void loadPath(currentPath)
  }

  const goTo = (index: number) => {
    if (index < 0 || index >= crumbs.length) return
    const next = crumbs.slice(0, index + 1)
    setCrumbs(next)
    void loadPath(next[next.length - 1].path)
  }

  const enterFolder = (entry: RemoteEntry) => {
    if (!entry.isDir) return
    setCrumbs((prev) => [...prev, { name: entry.name, path: entry.path }])
    void loadPath(entry.path)
  }

  const selectNode = (node: RemoteEntry) => {
    setCrumbs([
      { name: '已授权文件夹', path: '' },
      { name: node.name, path: node.path },
    ])
    void loadPath(node.path)
  }

  const toggleNode = async (node: RemoteEntry) => {
    const open = treeExpanded.has(node.path)
    setTreeExpanded((prev) => {
      const next = new Set(prev)
      if (open) next.delete(node.path)
      else next.add(node.path)
      return next
    })
    if (open || treeChildren[node.path] || treeLoading.has(node.path)) return
    setTreeLoading((prev) => new Set(prev).add(node.path))
    try {
      const list = await fetchListing(node.path)
      setTreeChildren((prev) => ({
        ...prev,
        [node.path]: list.filter((entry) => entry.isDir),
      }))
    } catch (err) {
      setError(String(err))
    } finally {
      setTreeLoading((prev) => {
        const next = new Set(prev)
        next.delete(node.path)
        return next
      })
    }
  }

  const download = async (entry: RemoteEntry) => {
    if (entry.isDir || downloading.has(entry.path)) return
    setDownloading((prev) => new Set(prev).add(entry.path))
    try {
      await onDownload(peerId, entry.path)
    } finally {
      setDownloading((prev) => {
        const next = new Set(prev)
        next.delete(entry.path)
        return next
      })
    }
  }

  const renderTreeNode = (node: RemoteEntry, depth: number): ReactNode => {
    const expanded = treeExpanded.has(node.path)
    const nodeLoading = treeLoading.has(node.path)
    return (
      <div key={node.path}>
        <div
          className={`explorer-tree-row${currentPath === node.path ? ' selected' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => selectNode(node)}
        >
          <button
            type="button"
            className={`explorer-tree-arrow${expanded ? ' open' : ''}`}
            aria-label={expanded ? '收起' : '展开'}
            onClick={(event) => {
              event.stopPropagation()
              void toggleNode(node)
            }}
          >
            <ChevronRight size={13} />
          </button>
          <Folder size={15} className="explorer-tree-icon" />
          <span className="explorer-tree-name">{node.name}</span>
        </div>
        {expanded && nodeLoading && <div className="explorer-tree-hint">加载中…</div>}
        {expanded &&
          (treeChildren[node.path] ?? []).map((child) => renderTreeNode(child, depth + 1))}
      </div>
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="remote-explorer-dialog max-w-[920px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderSearch size={16} />
            远程文件 · {peerName}
          </DialogTitle>
          <DialogDescription>
            只读访问，仅显示对方授权的文件夹，下载文件会保存到本机接收目录。
          </DialogDescription>
        </DialogHeader>

        <div className="explorer-toolbar">
          <div className="explorer-nav">
            <button
              type="button"
              className="explorer-tool"
              aria-label="向上"
              disabled={crumbs.length <= 1}
              onClick={() => goTo(crumbs.length - 2)}
            >
              <ArrowUp size={15} />
            </button>
            <button
              type="button"
              className="explorer-tool"
              aria-label="刷新"
              onClick={refresh}
            >
              <RefreshCw size={14} />
            </button>
          </div>
          <div className="explorer-address">
            {crumbs.map((crumb, index) => (
              <button
                key={`${crumb.path}-${index}`}
                type="button"
                className={index === crumbs.length - 1 ? 'current' : ''}
                onClick={() => goTo(index)}
              >
                {crumb.name}
              </button>
            ))}
          </div>
          {loading && <Loader2 size={15} className="spin" />}
        </div>

        <div className="explorer-body">
          <aside className="explorer-tree" role="tree" aria-label="授权目录">
            {rootNodes.length === 0 && (
              <div className="explorer-tree-hint">没有授权的文件夹</div>
            )}
            {rootNodes.map((node) => renderTreeNode(node, 0))}
          </aside>

          <div className="explorer-main">
            <div className="explorer-columns">
              <span className="col-name">名称</span>
              <span className="col-date">修改日期</span>
              <span className="col-type">类型</span>
              <span className="col-size">大小</span>
              <span className="col-action" />
            </div>
            <div className="explorer-list">
              {error && <div className="explorer-empty error">{error}</div>}
              {!error && !loading && entries.length === 0 && (
                <div className="explorer-empty">此文件夹为空</div>
              )}
              {entries.map((entry) => (
                <div
                  key={entry.path}
                  className={`explorer-row${entry.isDir ? ' dir' : ''}${
                    selectedPath === entry.path ? ' selected' : ''
                  }`}
                  onClick={() => setSelectedPath(entry.path)}
                  onDoubleClick={() =>
                    entry.isDir ? enterFolder(entry) : void download(entry)
                  }
                >
                  <span className="col-name">
                    {entry.isDir ? (
                      <Folder size={16} className="explorer-row-icon dir" />
                    ) : (
                      <File size={16} className="explorer-row-icon" />
                    )}
                    <span className="explorer-row-name" title={entry.name}>
                      {entry.name}
                    </span>
                  </span>
                  <span className="col-date">{formatDate(entry.modified)}</span>
                  <span className="col-type">{typeLabel(entry)}</span>
                  <span className="col-size">
                    {entry.isDir ? '' : formatSize(entry.size)}
                  </span>
                  <span className="col-action">
                    {!entry.isDir && (
                      <button
                        type="button"
                        className="explorer-download"
                        aria-label={`下载 ${entry.name}`}
                        disabled={downloading.has(entry.path)}
                        onClick={(event) => {
                          event.stopPropagation()
                          void download(entry)
                        }}
                      >
                        {downloading.has(entry.path) ? (
                          <Loader2 size={14} className="spin" />
                        ) : (
                          <Download size={14} />
                        )}
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="explorer-footer">
          <span className="explorer-count">{entries.length} 个项目 · 只读</span>
          <Button variant="outline" className="settings-footer-btn" onClick={onStop}>
            断开连接
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
