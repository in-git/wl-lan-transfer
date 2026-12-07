import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  LayoutGrid,
  List,
  ListChecks,
  Loader2,
  Package,
  Play,
  QrCode,
  RefreshCw,
} from 'lucide-react'
import { Button } from './ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from './ui/tooltip'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from './ui/context-menu'
import FileTypeIcon from './FileTypeIcon'
import QrCodeModal from './QrCodeModal'
import { formatSize } from '../lib/format'
import type { RemoteEntry, RemoteListing, RemoteSelectionItem } from '../types'

interface RemoteExplorerProps {
  peerId: string
  roots: string[]
  onList: (peerId: string, path: string) => Promise<RemoteListing>
  onPreviewUrl: (peerId: string, path: string) => Promise<string>
  onDownload: (peerId: string, path: string, name?: string) => Promise<string | null>
  onStartDownload: (peerId: string, path: string, name?: string) => Promise<string | null>
  onZipDownload: (peerId: string, items: RemoteSelectionItem[]) => Promise<string | null>
  onOpenFile: (path: string) => void
  onNativeDrag: (path: string) => void
  onStop: () => void
}

interface Crumb {
  name: string
  path: string
}

interface ExplorerLocation {
  crumbs: Crumb[]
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

/** macOS 风格的双色文件夹图标 */
const MacFolderIcon = ({ size = 16 }: { size?: number }) => (
  <svg
    className="mac-folder-icon"
    width={size}
    height={size}
    viewBox="0 0 20 20"
    aria-hidden="true"
  >
    <path
      className="folder-back"
      d="M2.2 5.4c0-.9.7-1.6 1.6-1.6h3.5l1.5 1.7h7.4c.9 0 1.6.7 1.6 1.6v7.5c0 .9-.7 1.6-1.6 1.6H3.8c-.9 0-1.6-.7-1.6-1.6z"
    />
    <path
      className="folder-front"
      d="M2.2 8.1h15.6v6.5c0 .9-.7 1.6-1.6 1.6H3.8c-.9 0-1.6-.7-1.6-1.6z"
    />
  </svg>
)

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'bmp',
  'svg',
  'avif',
  'heic',
])

const VIDEO_EXTENSIONS = new Set([
  'mp4',
  'm4v',
  'mov',
  'webm',
  'mkv',
  'avi',
  'wmv',
])

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
}

const isImageEntry = (entry: RemoteEntry) =>
  !entry.isDir && IMAGE_EXTENSIONS.has(extensionOf(entry.name))

const isVideoEntry = (entry: RemoteEntry) =>
  !entry.isDir && VIDEO_EXTENSIONS.has(extensionOf(entry.name))

/** 网格视图每批渲染数量，滚动到底部继续追加 */
const GRID_PAGE_SIZE = 60

const typeLabel = (entry: RemoteEntry) => {
  if (entry.isDir) return '文件夹'
  const dot = entry.name.lastIndexOf('.')
  if (dot <= 0 || dot === entry.name.length - 1) return '文件'
  return `${entry.name.slice(dot + 1).toUpperCase()} 文件`
}

const toSelection = (entry: RemoteEntry): RemoteSelectionItem => ({
  path: entry.path,
  name: entry.name,
  isDir: entry.isDir,
})

/** 资源管理器结构的远程文件浏览模块 */
export function RemoteExplorer({
  peerId,
  roots,
  onList,
  onPreviewUrl,
  onDownload,
  onStartDownload,
  onZipDownload,
  onOpenFile,
  onNativeDrag,
  onStop,
}: RemoteExplorerProps) {
  const [treeChildren, setTreeChildren] = useState<Record<string, RemoteEntry[]>>({})
  const [treeExpanded, setTreeExpanded] = useState<Set<string>>(new Set())
  const [treeLoading, setTreeLoading] = useState<Set<string>>(new Set())
  const [crumbs, setCrumbs] = useState<Crumb[]>([{ name: '已授权文件夹', path: '' }])
  const [currentPath, setCurrentPath] = useState('')
  const [entries, setEntries] = useState<RemoteEntry[]>([])
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set())
  const [hasSelection, setHasSelection] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState<Set<string>>(new Set())
  const [zipping, setZipping] = useState(false)
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('grid')
  const [qrTarget, setQrTarget] = useState<{ path: string; title: string } | null>(null)
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({})
  const [mediaFailed, setMediaFailed] = useState<Record<string, boolean>>({})
  /** 通过根目录列表获取真实显示名（安卓为 content URI，需用对方返回的名称） */
  const [listedRoots, setListedRoots] = useState<RemoteEntry[] | null>(null)
  const [marquee, setMarquee] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  /** 框选过程中命中的文件，实时高亮 */
  const [marqueePaths, setMarqueePaths] = useState<Set<string>>(new Set())
  const [visibleCount, setVisibleCount] = useState(GRID_PAGE_SIZE)
  const listingCache = useRef<Record<string, RemoteEntry[]>>({})
  const localCache = useRef<Record<string, string>>({})
  const anchorPath = useRef('')
  const gridRef = useRef<HTMLDivElement>(null)
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null)
  const marqueeRectRef = useRef({ left: 0, top: 0, width: 0, height: 0 })
  const marqueeAdditiveRef = useRef(false)
  const suppressGridClickRef = useRef(false)
  const historyRef = useRef<ExplorerLocation[]>([
    { crumbs: [{ name: '已授权文件夹', path: '' }], path: '' },
  ])
  const historyIndexRef = useRef(0)
  const [canBack, setCanBack] = useState(false)
  const [canForward, setCanForward] = useState(false)

  const fallbackRoots: RemoteEntry[] = roots.map((path) => ({
    name: rootName(path),
    path,
    isDir: true,
    size: 0,
    modified: 0,
  }))
  const rootNodes = listedRoots ?? fallbackRoots

  useEffect(() => {
    let alive = true
    setListedRoots(null)
    onList(peerId, '')
      .then((listing) => {
        if (!alive) return
        const dirs = listing.entries.filter((entry) => entry.isDir)
        if (dirs.length > 0) setListedRoots(dirs)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [peerId, onList, roots])

  useEffect(() => {
    let alive = true
    const pending = entries.filter(
      (entry) =>
        (isImageEntry(entry) || isVideoEntry(entry)) &&
        !mediaUrls[entry.path] &&
        !mediaFailed[entry.path],
    )
    if (pending.length === 0) return
    void Promise.all(
      pending.map(async (entry) => {
        try {
          return [entry.path, await onPreviewUrl(peerId, entry.path)] as const
        } catch {
          return [entry.path, ''] as const
        }
      }),
    ).then((pairs) => {
      if (!alive) return
      const next: Record<string, string> = {}
      const failed: Record<string, boolean> = {}
      pairs.forEach(([path, url]) => {
        if (url) next[path] = url
        else failed[path] = true
      })
      if (Object.keys(next).length > 0) {
        setMediaUrls((prev) => ({ ...prev, ...next }))
      }
      if (Object.keys(failed).length > 0) {
        setMediaFailed((prev) => ({ ...prev, ...failed }))
      }
    })
    return () => {
      alive = false
    }
  }, [entries, peerId, onPreviewUrl, mediaUrls, mediaFailed])

  const selectedEntries = entries.filter((entry) => selectedPaths.has(entry.path))

  const fetchListing = async (path: string) => {
    const cached = listingCache.current[path]
    if (path !== '' && cached) return cached
    const listing = await onList(peerId, path)
    listingCache.current[path] = listing.entries
    return listing.entries
  }

  const loadPath = async (path: string) => {
    setCurrentPath(path)
    setSelectedPaths(new Set())
    setMarquee(null)
    setMarqueePaths(new Set())
    setVisibleCount(GRID_PAGE_SIZE)
    setError('')
    setHasSelection(path !== '')
    if (!path) {
      setEntries([])
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      setEntries(await fetchListing(path))
    } catch (err) {
      setEntries([])
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }

  const applyLocation = (location: ExplorerLocation, push: boolean) => {
    setCrumbs(location.crumbs)
    if (push) {
      const next = historyRef.current.slice(0, historyIndexRef.current + 1)
      next.push(location)
      historyRef.current = next
      historyIndexRef.current = next.length - 1
    }
    setCanBack(historyIndexRef.current > 0)
    setCanForward(historyIndexRef.current < historyRef.current.length - 1)
    void loadPath(location.path)
  }

  const navigateTo = (nextCrumbs: Crumb[]) => {
    const path = nextCrumbs[nextCrumbs.length - 1]?.path ?? ''
    applyLocation({ crumbs: nextCrumbs, path }, true)
  }

  const goBack = () => {
    if (historyIndexRef.current <= 0) return
    historyIndexRef.current -= 1
    const location = historyRef.current[historyIndexRef.current]
    setCrumbs(location.crumbs)
    setCanBack(historyIndexRef.current > 0)
    setCanForward(true)
    void loadPath(location.path)
  }

  const goForward = () => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return
    historyIndexRef.current += 1
    const location = historyRef.current[historyIndexRef.current]
    setCrumbs(location.crumbs)
    setCanBack(true)
    setCanForward(historyIndexRef.current < historyRef.current.length - 1)
    void loadPath(location.path)
  }

  const refresh = () => {
    if (!hasSelection) return
    delete listingCache.current[currentPath]
    void loadPath(currentPath)
  }

  const goTo = (index: number) => {
    if (index < 0 || index >= crumbs.length || index === crumbs.length - 1) return
    navigateTo(crumbs.slice(0, index + 1))
  }

  const enterFolder = (entry: RemoteEntry) => {
    if (!entry.isDir) return
    navigateTo([...crumbs, { name: entry.name, path: entry.path }])
  }

  const selectNode = (node: RemoteEntry) => {
    navigateTo([
      { name: '已授权文件夹', path: '' },
      { name: node.name, path: node.path },
    ])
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

  const ensureLocal = async (entry: RemoteEntry) => {
    const cached = localCache.current[entry.path]
    if (cached) return cached
    const local = await onDownload(peerId, entry.path, entry.name)
    if (local) localCache.current[entry.path] = local
    return local
  }

  const downloadEntry = async (entry: RemoteEntry) => {
    if (entry.isDir) {
      await zipEntries([entry])
      return
    }
    if (downloading.has(entry.path)) return
    setDownloading((prev) => new Set(prev).add(entry.path))
    try {
      await onStartDownload(peerId, entry.path, entry.name)
    } finally {
      setDownloading((prev) => {
        const next = new Set(prev)
        next.delete(entry.path)
        return next
      })
    }
  }

  const openEntry = async (entry: RemoteEntry) => {
    if (entry.isDir) {
      enterFolder(entry)
      return
    }
    const local = await ensureLocal(entry)
    if (local) onOpenFile(local)
  }

  /** 双击仅进入文件夹，不再把文件保存到本机 */
  const handleDoubleClick = (entry: RemoteEntry) => {
    if (entry.isDir) enterFolder(entry)
  }

  const showQr = async (entry: RemoteEntry) => {
    if (entry.isDir) return
    const local = await ensureLocal(entry)
    if (local) setQrTarget({ path: local, title: entry.name })
  }

  const zipEntries = async (items: RemoteEntry[]) => {
    if (!items.length || zipping) return
    setZipping(true)
    try {
      await onZipDownload(peerId, items.map(toSelection))
    } finally {
      setZipping(false)
    }
  }

  const allSelected = entries.length > 0 && selectedPaths.size === entries.length

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedPaths(new Set())
      return
    }
    setSelectedPaths(new Set(entries.map((entry) => entry.path)))
    anchorPath.current = entries[0]?.path ?? ''
  }

  const downloadSelection = async () => {
    if (zipping) return
    if (selectedEntries.length === 1 && !selectedEntries[0].isDir) {
      await downloadEntry(selectedEntries[0])
      return
    }
    await zipEntries(selectedEntries)
  }

  const shareSelectionQr = async () => {
    if (selectedEntries.length !== 1 || selectedEntries[0].isDir) return
    await showQr(selectedEntries[0])
  }

  const cardSelected = (path: string) =>
    selectedPaths.has(path) || (marquee !== null && marqueePaths.has(path))

  const selectEntry = (entry: RemoteEntry, event: MouseEvent) => {
    const paths = entries.map((item) => item.path)
    if (event.shiftKey && anchorPath.current) {
      const start = paths.indexOf(anchorPath.current)
      const end = paths.indexOf(entry.path)
      if (start >= 0 && end >= 0) {
        const [from, to] = start < end ? [start, end] : [end, start]
        setSelectedPaths(new Set(paths.slice(from, to + 1)))
        return
      }
    }
    if (event.metaKey || event.ctrlKey) {
      setSelectedPaths((prev) => {
        const next = new Set(prev)
        if (next.has(entry.path)) next.delete(entry.path)
        else next.add(entry.path)
        return next
      })
    } else {
      setSelectedPaths(new Set([entry.path]))
    }
    anchorPath.current = entry.path
  }

  const startMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== event.currentTarget) return
    const grid = gridRef.current
    if (!grid) return
    const rect = grid.getBoundingClientRect()
    marqueeStartRef.current = {
      x: event.clientX - rect.left + grid.scrollLeft,
      y: event.clientY - rect.top + grid.scrollTop,
    }
    marqueeRectRef.current = {
      left: marqueeStartRef.current.x,
      top: marqueeStartRef.current.y,
      width: 0,
      height: 0,
    }
    marqueeAdditiveRef.current = event.ctrlKey || event.metaKey
    setMarqueePaths(new Set())
    setMarquee({ ...marqueeRectRef.current })
    grid.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  const moveMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = marqueeStartRef.current
    const grid = gridRef.current
    if (!start || !grid) return
    const rect = grid.getBoundingClientRect()
    const x = event.clientX - rect.left + grid.scrollLeft
    const y = event.clientY - rect.top + grid.scrollTop
    const next = {
      left: Math.min(start.x, x),
      top: Math.min(start.y, y),
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y),
    }
    marqueeRectRef.current = next
    setMarquee(next)

    // 框选过程中实时高亮命中的文件
    const left = rect.left + next.left - grid.scrollLeft
    const top = rect.top + next.top - grid.scrollTop
    const right = left + next.width
    const bottom = top + next.height
    const picked = new Set<string>()
    grid.querySelectorAll<HTMLElement>('[data-explorer-path]').forEach((el) => {
      const box = el.getBoundingClientRect()
      if (box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom) {
        const path = el.dataset.explorerPath
        if (path) picked.add(path)
      }
    })
    setMarqueePaths(picked)
  }

  const endMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    const grid = gridRef.current
    if (!grid || !marqueeStartRef.current) return
    const area = marqueeRectRef.current
    const moved = area.width > 3 || area.height > 3
    if (moved) {
      const rect = grid.getBoundingClientRect()
      const left = rect.left + area.left - grid.scrollLeft
      const top = rect.top + area.top - grid.scrollTop
      const right = left + area.width
      const bottom = top + area.height
      const next = new Set<string>(marqueeAdditiveRef.current ? selectedPaths : [])
      grid.querySelectorAll<HTMLElement>('[data-explorer-path]').forEach((el) => {
        const box = el.getBoundingClientRect()
        if (box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom) {
          const path = el.dataset.explorerPath
          if (path) next.add(path)
        }
      })
      setSelectedPaths(next)
      suppressGridClickRef.current = true
    }
    marqueeStartRef.current = null
    setMarquee(null)
    setMarqueePaths(new Set())
    if (grid.hasPointerCapture(event.pointerId)) {
      grid.releasePointerCapture(event.pointerId)
    }
  }

  const prepareContext = (entry: RemoteEntry) => {
    if (!selectedPaths.has(entry.path)) {
      setSelectedPaths(new Set([entry.path]))
      anchorPath.current = entry.path
    }
  }

  const startDrag = (entry: RemoteEntry) => (event: DragEvent) => {
    event.preventDefault()
    if (entry.isDir) return
    const cached = localCache.current[entry.path]
    if (cached) {
      onNativeDrag(cached)
      return
    }
    void ensureLocal(entry).then((local) => {
      if (local) onNativeDrag(local)
    })
  }

  const contextItems = (entry: RemoteEntry) => {
    const targetItems =
      selectedPaths.has(entry.path) && selectedEntries.length > 1 ? selectedEntries : [entry]
    return (
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => void openEntry(entry)}>
          <ExternalLink size={14} />
          {entry.isDir ? '打开文件夹' : '打开'}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void downloadEntry(entry)}>
          <Download size={14} />
          下载
        </ContextMenuItem>
        {!entry.isDir && (
          <ContextMenuItem onSelect={() => void showQr(entry)}>
            <QrCode size={14} />
            二维码分享
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={zipping}
          onSelect={() => void zipEntries(targetItems)}
        >
          <Package size={14} />
          打包下载
        </ContextMenuItem>
      </ContextMenuContent>
    )
  }

  const renderActionButtons = (entry: RemoteEntry, compact: boolean) => (
    <span className={compact ? 'explorer-actions compact' : 'explorer-actions'}>
      <button
        type="button"
        className="explorer-action"
        title={entry.isDir ? '打包下载' : '下载'}
        aria-label={entry.isDir ? `打包下载 ${entry.name}` : `下载 ${entry.name}`}
        disabled={downloading.has(entry.path) || zipping}
        draggable={false}
        onDragStart={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation()
          void downloadEntry(entry)
        }}
      >
        {downloading.has(entry.path) ? (
          <Loader2 size={14} className="spin" />
        ) : (
          <Download size={14} />
        )}
      </button>
      {!entry.isDir && (
        <button
          type="button"
          className="explorer-action"
          title="二维码分享"
          aria-label={`二维码分享 ${entry.name}`}
          draggable={false}
          onDragStart={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation()
            void showQr(entry)
          }}
        >
          <QrCode size={14} />
        </button>
      )}
    </span>
  )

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
            <ChevronRight size={12} />
          </button>
          <MacFolderIcon size={15} />
          <span className="explorer-tree-name">{node.name}</span>
        </div>
        {expanded && nodeLoading && <div className="explorer-tree-hint">加载中…</div>}
        {expanded &&
          (treeChildren[node.path] ?? []).map((child) => renderTreeNode(child, depth + 1))}
      </div>
    )
  }

  const renderRow = (entry: RemoteEntry) => (
    <ContextMenu key={entry.path}>
      <ContextMenuTrigger asChild>
        <div
          className={`explorer-row${entry.isDir ? ' dir' : ''}${
            selectedPaths.has(entry.path) ? ' selected' : ''
          }`}
          onClick={(event) => selectEntry(entry, event)}
          onDoubleClick={() => handleDoubleClick(entry)}
          onContextMenu={() => prepareContext(entry)}
          draggable={!entry.isDir}
          onDragStart={startDrag(entry)}
        >
          <span className="col-name">
            {entry.isDir ? (
              <MacFolderIcon size={18} />
            ) : (
              <FileTypeIcon fileName={entry.name} size={16} />
            )}
            <span className="explorer-row-name" title={entry.name}>
              {entry.name}
            </span>
          </span>
          <span className="col-date">{formatDate(entry.modified)}</span>
          <span className="col-type">{typeLabel(entry)}</span>
          <span className="col-size">{entry.isDir ? '' : formatSize(entry.size)}</span>
          <span className="col-action">{renderActionButtons(entry, true)}</span>
        </div>
      </ContextMenuTrigger>
      {contextItems(entry)}
    </ContextMenu>
  )

  const renderCardPreview = (entry: RemoteEntry) => {
    const url = mediaUrls[entry.path]
    const failed = mediaFailed[entry.path]
    if (entry.isDir) return <MacFolderIcon size={44} />
    if (isImageEntry(entry) && url && !failed) {
      return (
        <img
          src={url}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() =>
            setMediaFailed((prev) => ({ ...prev, [entry.path]: true }))
          }
        />
      )
    }
    if (isVideoEntry(entry) && url && !failed) {
      return (
        <>
          <video
            src={url}
            muted
            playsInline
            preload="metadata"
            draggable={false}
            onError={() =>
              setMediaFailed((prev) => ({ ...prev, [entry.path]: true }))
            }
          />
          <span className="explorer-video-play">
            <Play size={11} fill="currentColor" />
          </span>
        </>
      )
    }
    return <FileTypeIcon fileName={entry.name} size={34} />
  }

  const renderCard = (entry: RemoteEntry) => {
    const mediaReady =
      !entry.isDir &&
      (isImageEntry(entry) || isVideoEntry(entry)) &&
      Boolean(mediaUrls[entry.path]) &&
      !mediaFailed[entry.path]
    return (
    <ContextMenu key={entry.path}>
      <ContextMenuTrigger asChild>
        <div
          className={`explorer-card${cardSelected(entry.path) ? ' selected' : ''}`}
          data-explorer-path={entry.path}
          onClick={(event) => selectEntry(entry, event)}
          onDoubleClick={() => handleDoubleClick(entry)}
          onContextMenu={() => prepareContext(entry)}
          draggable={!entry.isDir}
          onDragStart={startDrag(entry)}
        >
          <div className={`explorer-card-preview${mediaReady ? ' is-media' : ''}`}>
            {renderCardPreview(entry)}
          </div>
          {cardSelected(entry.path) && (
            <span className="explorer-card-check">
              <Check size={11} strokeWidth={3} />
            </span>
          )}
          {renderActionButtons(entry, true)}
          <div className="explorer-card-info">
            <div className="explorer-card-name" title={entry.name}>
              {entry.name}
            </div>
            <div className="explorer-card-meta">
              {entry.isDir ? '文件夹' : typeLabel(entry)}
              {!entry.isDir && ` · ${formatSize(entry.size)}`}
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      {contextItems(entry)}
    </ContextMenu>
    )
  }

  return (
    <div className="remote-explorer">
      <div className="explorer-toolbar">
        <div className="explorer-nav">
          <button
            type="button"
            className="explorer-tool"
            aria-label="后退"
            title="后退"
            disabled={!canBack}
            onClick={goBack}
          >
            <ArrowLeft size={15} />
          </button>
          <button
            type="button"
            className="explorer-tool"
            aria-label="前进"
            title="前进"
            disabled={!canForward}
            onClick={goForward}
          >
            <ArrowRight size={15} />
          </button>
          <button
            type="button"
            className="explorer-tool"
            aria-label="刷新"
            title="刷新"
            disabled={!hasSelection}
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
        <div className="explorer-view-toggle" role="group" aria-label="视图模式">
          <button
            type="button"
            className={viewMode === 'list' ? 'active' : ''}
            title="列表"
            aria-label="列表视图"
            onClick={() => setViewMode('list')}
          >
            <List size={14} />
          </button>
          <button
            type="button"
            className={viewMode === 'grid' ? 'active' : ''}
            title="网格"
            aria-label="网格视图"
            onClick={() => setViewMode('grid')}
          >
            <LayoutGrid size={14} />
          </button>
        </div>
        <div className="explorer-selection-tools">
          {selectedPaths.size > 0 && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="explorer-tool"
                    aria-label="下载所选"
                    disabled={zipping}
                    onClick={() => void downloadSelection()}
                  >
                    {zipping ? (
                      <Loader2 size={14} className="spin" />
                    ) : (
                      <Download size={14} />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent>下载所选</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="explorer-tool"
                    aria-label="二维码分享"
                    disabled={
                      selectedEntries.length !== 1 || selectedEntries[0].isDir
                    }
                    onClick={() => void shareSelectionQr()}
                  >
                    <QrCode size={14} />
                  </button>
                </TooltipTrigger>
                <TooltipContent>二维码分享</TooltipContent>
              </Tooltip>
            </>
          )}
          <button
            type="button"
            className="explorer-select-all"
            disabled={!hasSelection || entries.length === 0}
            onClick={toggleSelectAll}
          >
            <ListChecks size={14} />
            <span>{allSelected ? '取消全选' : '全选'}</span>
          </button>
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
          {viewMode === 'list' ? (
            <>
              <div className="explorer-columns">
                <span className="col-name">名称</span>
                <span className="col-date">修改日期</span>
                <span className="col-type">类型</span>
                <span className="col-size">大小</span>
                <span className="col-action" />
              </div>
              <div
                className="explorer-list"
                onClick={(event) => {
                  if (event.target === event.currentTarget) setSelectedPaths(new Set())
                }}
              >
                {!hasSelection && <div className="explorer-empty">选择目录后操作</div>}
                {hasSelection && error && <div className="explorer-empty error">{error}</div>}
                {hasSelection && !error && !loading && entries.length === 0 && (
                  <div className="explorer-empty">此文件夹为空</div>
                )}
                {entries.map(renderRow)}
              </div>
            </>
          ) : (
            <div
              ref={gridRef}
              className="explorer-grid"
              onPointerDown={startMarquee}
              onPointerMove={moveMarquee}
              onPointerUp={endMarquee}
              onPointerCancel={endMarquee}
              onScroll={(event) => {
                const el = event.currentTarget
                if (el.scrollTop + el.clientHeight < el.scrollHeight - 120) return
                setVisibleCount((count) =>
                  count >= entries.length
                    ? count
                    : Math.min(count + GRID_PAGE_SIZE, entries.length),
                )
              }}
              onClick={(event) => {
                if (event.target !== event.currentTarget) return
                if (suppressGridClickRef.current) {
                  suppressGridClickRef.current = false
                  return
                }
                setSelectedPaths(new Set())
              }}
            >
              {!hasSelection && <div className="explorer-empty">选择目录后操作</div>}
              {hasSelection && error && <div className="explorer-empty error">{error}</div>}
              {hasSelection && !error && !loading && entries.length === 0 && (
                <div className="explorer-empty">此文件夹为空</div>
              )}
              {entries.slice(0, visibleCount).map(renderCard)}
              {marquee && (
                <div
                  className="explorer-marquee"
                  style={{
                    left: marquee.left,
                    top: marquee.top,
                    width: marquee.width,
                    height: marquee.height,
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>

      <div className="explorer-footer">
        <span className="explorer-count">
          {hasSelection ? `${entries.length} 个项目` : '选择目录后操作'}
          {selectedPaths.size > 0 ? ` · 已选 ${selectedPaths.size}` : ''}
        </span>
        <div className="explorer-footer-actions">
          {selectedPaths.size > 0 && (
            <Button
              variant="outline"
              className="settings-footer-btn"
              disabled={zipping}
              onClick={() => void zipEntries(selectedEntries)}
            >
              {zipping ? <Loader2 size={13} className="spin" /> : <Package size={13} />}
              打包下载 ({selectedPaths.size})
            </Button>
          )}
          <Button variant="outline" className="settings-footer-btn" onClick={onStop}>
            断开连接
          </Button>
        </div>
      </div>

      <QrCodeModal
        open={Boolean(qrTarget)}
        path={qrTarget?.path ?? null}
        title={qrTarget?.title ?? ''}
        onClose={() => setQrTarget(null)}
      />
    </div>
  )
}
