import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Download, ExternalLink, LayoutGrid, Package, QrCode } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '../../components/ui/context-menu'
import QrCodeModal from '../../components/QrCodeModal'
import { TaskDock } from '../../components/TaskDock'
import { useT } from '../../i18n'
import { formatSize } from '../../lib/format'
import type {
  RemoteDownloadEvent,
  RemoteEntry,
  RemoteListing,
  RemoteSelectionItem,
} from '../../types'
import ExplorerCard from './ExplorerCard'
import ExplorerRow from './ExplorerRow'
import ExplorerToolbar from './ExplorerToolbar'
import ExplorerTree from './ExplorerTree'
import {
  GRID_PAGE_SIZE,
  isImageEntry,
  isVideoEntry,
  rootName,
  toSelection,
  type Crumb,
  type ExplorerLocation,
} from './helpers'

/** 未选中时仅对小于该体积的文件提前准备拖拽载荷 */
const DRAG_PREFETCH_LIMIT = 16 * 1024 * 1024

interface RemoteExplorerProps {
  peerId: string
  roots: string[]
  onList: (peerId: string, path: string, enter?: boolean) => Promise<RemoteListing>
  onPreviewUrl: (peerId: string, path: string) => Promise<string>
  onDownload: (peerId: string, path: string, name?: string, open?: boolean) => Promise<string | null>
  onStartDownload: (peerId: string, path: string, name?: string) => Promise<string | null>
  onZipDownload: (peerId: string, items: RemoteSelectionItem[]) => Promise<string | null>
  onPrepareDrag: (peerId: string, items: RemoteSelectionItem[]) => Promise<string[] | null>
  onOpenFile: (path: string) => void
  onNativeDrag: (paths: string[]) => void
  remoteTasks: RemoteDownloadEvent[]
  onPauseDownload: (id: string) => void
  onResumeDownload: (id: string) => void
  onCancelDownload: (id: string) => void
  onDismissDownload: (id: string) => void
}

/** 资源管理器结构的远程文件浏览模块 */
export default function RemoteExplorer({
  peerId,
  roots,
  onList,
  onPreviewUrl,
  onDownload,
  onStartDownload,
  onZipDownload,
  onPrepareDrag,
  onOpenFile,
  onNativeDrag,
  remoteTasks,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onDismissDownload,
}: RemoteExplorerProps) {
  const t = useT()
  const [treeChildren, setTreeChildren] = useState<Record<string, RemoteEntry[]>>({})
  const [treeExpanded, setTreeExpanded] = useState<Set<string>>(new Set())
  const [treeLoading, setTreeLoading] = useState<Set<string>>(new Set())
  const [crumbs, setCrumbs] = useState<Crumb[]>([
    { name: t('remote.authorizedFolders'), path: '' },
  ])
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
  const [gridColumns, setGridColumns] = useState(8)
  const listingCache = useRef<Record<string, RemoteEntry[]>>({})
  const localCache = useRef<Record<string, string>>({})
  /** 拖拽载荷缓存：key 为选中集合路径签名，value 为本地路径列表 */
  const dragCache = useRef<Record<string, string[]>>({})
  const treeChildrenRef = useRef(treeChildren)
  treeChildrenRef.current = treeChildren
  const treeLoadingRef = useRef(treeLoading)
  treeLoadingRef.current = treeLoading
  /** 正在准备的拖拽载荷，避免重复下载 */
  const dragPreparing = useRef<Record<string, Promise<string[] | null> | undefined>>({})
  /** 正在准备本地副本的文件，用于显示准备状态 */
  const [preparingPaths, setPreparingPaths] = useState<Set<string>>(new Set())
  /** 悬停预取定时器：拖拽手势开始前先把文件准备好 */
  const hoverPrefetchTimer = useRef(0)
  const anchorPath = useRef('')
  const gridRef = useRef<HTMLDivElement>(null)
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null)
  const marqueeRectRef = useRef({ left: 0, top: 0, width: 0, height: 0 })
  const marqueeAdditiveRef = useRef(false)
  const suppressGridClickRef = useRef(false)
  const historyRef = useRef<ExplorerLocation[]>([
    { crumbs: [{ name: t('remote.authorizedFolders'), path: '' }], path: '' },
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
  const totalSize = entries.reduce((sum, entry) => sum + (entry.isDir ? 0 : entry.size), 0)

  const fetchListing = async (path: string, enter = false) => {
    const cached = listingCache.current[path]
    if (!enter && path !== '' && cached) return cached
    const listing = await onList(peerId, path, enter)
    listingCache.current[path] = listing.entries
    return listing.entries
  }

  /** 主区域进入文件夹时，同步展开左侧目录树并补齐路径上的节点 */
  useEffect(() => {
    const parents = crumbs
      .slice(0, -1)
      .map((crumb) => crumb.path)
      .filter(Boolean)
    if (parents.length === 0) return
    setTreeExpanded((prev) => {
      let changed = false
      const next = new Set(prev)
      parents.forEach((path) => {
        if (!next.has(path)) {
          next.add(path)
          changed = true
        }
      })
      return changed ? next : prev
    })
    const missing = parents.filter(
      (path) => !treeChildrenRef.current[path] && !treeLoadingRef.current.has(path),
    )
    missing.forEach((path) => {
      setTreeLoading((prev) => new Set(prev).add(path))
      void fetchListing(path)
        .then((list) => {
          setTreeChildren((prev) => ({
            ...prev,
            [path]: list.filter((entry) => entry.isDir),
          }))
        })
        .catch(() => {})
        .finally(() => {
          setTreeLoading((prev) => {
            const next = new Set(prev)
            next.delete(path)
            return next
          })
        })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPath])

  const loadPath = async (path: string, enter = false) => {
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
      setEntries(await fetchListing(path, enter))
    } catch (err) {
      setEntries([])
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }

  const applyLocation = (location: ExplorerLocation, push: boolean, enter = false) => {
    setCrumbs(location.crumbs)
    if (push) {
      const next = historyRef.current.slice(0, historyIndexRef.current + 1)
      next.push(location)
      historyRef.current = next
      historyIndexRef.current = next.length - 1
    }
    setCanBack(historyIndexRef.current > 0)
    setCanForward(historyIndexRef.current < historyRef.current.length - 1)
    void loadPath(location.path, enter)
  }

  const navigateTo = (nextCrumbs: Crumb[], enter = false) => {
    const path = nextCrumbs[nextCrumbs.length - 1]?.path ?? ''
    applyLocation({ crumbs: nextCrumbs, path }, true, enter)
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

  const enterFolder = (entry: RemoteEntry, enter = false) => {
    if (!entry.isDir) return
    navigateTo([...crumbs, { name: entry.name, path: entry.path }], enter)
  }

  const selectNode = (node: RemoteEntry) => {
    navigateTo([
      { name: t('remote.authorizedFolders'), path: '' },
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

  const ensureLocal = async (entry: RemoteEntry, open = false) => {
    const cached = localCache.current[entry.path]
    if (cached) return cached
    const local = await onDownload(peerId, entry.path, entry.name, open)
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
    const local = await ensureLocal(entry, true)
    if (local) onOpenFile(local)
  }

  /** 双击仅进入文件夹，不再把文件保存到本机；仅双击进入记录浏览轨迹 */
  const handleDoubleClick = (entry: RemoteEntry) => {
    if (entry.isDir) enterFolder(entry, true)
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

  const dragKey = (items: RemoteEntry[]) => items.map((item) => item.path).join('|')

  /** 拖拽前准备本地副本，多选时整体准备，复用进行中的请求 */
  const prepareDrag = (items: RemoteEntry[]) => {
    const key = dragKey(items)
    const cached = dragCache.current[key]
    if (cached) return Promise.resolve(cached)
    const pending = dragPreparing.current[key]
    if (pending) return pending
    setPreparingPaths((prev) => {
      const next = new Set(prev)
      items.forEach((item) => next.add(item.path))
      return next
    })
    const promise = onPrepareDrag(peerId, items.map(toSelection))
      .then((local) => {
        if (local?.length) dragCache.current[key] = local
        return local
      })
      .finally(() => {
        delete dragPreparing.current[key]
        setPreparingPaths((prev) => {
          const next = new Set(prev)
          items.forEach((item) => next.delete(item.path))
          return next
        })
      })
    dragPreparing.current[key] = promise
    return promise
  }

  /** 拖拽目标：选中的多个文件整体拖出，否则仅拖出当前文件 */
  const dragTargets = (entry: RemoteEntry) =>
    selectedPaths.has(entry.path) && selectedEntries.length > 1 ? selectedEntries : [entry]

  /** 按下时提前准备拖拽载荷，让拖拽手势更快响应 */
  const prefetchDrag = (entry: RemoteEntry, selected: boolean) => {
    // 多选拖拽涉及打包下载，等 dragstart 时再准备，避免按下即触发大量下载
    if (selected && selectedEntries.length > 1) return
    if (dragPreparing.current[dragKey([entry])]) return
    if (!selected && (entry.isDir || entry.size > DRAG_PREFETCH_LIMIT)) return
    void prepareDrag([entry])
  }

  /** 悬停片刻即预取，保证 dragstart 时本地副本已就绪 */
  const queueHoverPrefetch = (entry: RemoteEntry) => {
    window.clearTimeout(hoverPrefetchTimer.current)
    if (marqueeStartRef.current || dragCache.current[dragKey([entry])]) return
    hoverPrefetchTimer.current = window.setTimeout(() => {
      prefetchDrag(entry, false)
    }, 150)
  }

  const cancelHoverPrefetch = () => {
    window.clearTimeout(hoverPrefetchTimer.current)
  }

  useEffect(() => () => window.clearTimeout(hoverPrefetchTimer.current), [])

  const startDrag = (entry: RemoteEntry) => (event: DragEvent) => {
    event.preventDefault()
    const targets = dragTargets(entry)
    if (targets.length === 1 && targets[0] === entry) {
      const cached = localCache.current[entry.path]
      if (cached) {
        onNativeDrag([cached])
        return
      }
    }
    void prepareDrag(targets).then((local) => {
      if (local?.length) onNativeDrag(local)
    })
  }

  const contextItems = (entry: RemoteEntry) => {
    const targetItems =
      selectedPaths.has(entry.path) && selectedEntries.length > 1 ? selectedEntries : [entry]
    return (
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => void openEntry(entry)}>
          <ExternalLink size={14} />
          {entry.isDir ? t('remote.openFolder') : t('common.open')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void downloadEntry(entry)}>
          <Download size={14} />
          {t('remote.download')}
        </ContextMenuItem>
        {!entry.isDir && (
          <ContextMenuItem onSelect={() => void showQr(entry)}>
            <QrCode size={14} />
            {t('remote.shareQr')}
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={zipping}
          onSelect={() => void zipEntries(targetItems)}
        >
          <Package size={14} />
          {t('remote.zipDownload')}
        </ContextMenuItem>
      </ContextMenuContent>
    )
  }

  return (
    <div className="remote-explorer">
      <ExplorerToolbar
        crumbs={crumbs}
        canBack={canBack}
        canForward={canForward}
        hasSelection={hasSelection}
        loading={loading}
        viewMode={viewMode}
        zipping={zipping}
        allSelected={allSelected}
        entriesCount={entries.length}
        selectedCount={selectedPaths.size}
        singleFileSelected={
          selectedEntries.length === 1 && !selectedEntries[0].isDir
        }
        onBack={goBack}
        onForward={goForward}
        onRefresh={refresh}
        onGoTo={goTo}
        onChangeView={setViewMode}
        onDownloadSelection={() => void downloadSelection()}
        onShareSelectionQr={() => void shareSelectionQr()}
        onToggleSelectAll={toggleSelectAll}
      />

      <div className="explorer-body">
        <ExplorerTree
          rootNodes={rootNodes}
          currentPath={currentPath}
          treeChildren={treeChildren}
          treeExpanded={treeExpanded}
          treeLoading={treeLoading}
          onSelect={selectNode}
          onToggle={(node) => void toggleNode(node)}
        />

        <div className="explorer-main">
          {viewMode === 'list' ? (
            <>
              <div className="explorer-columns">
                <span className="col-name">{t('remote.colName')}</span>
                <span className="col-date">{t('remote.colDate')}</span>
                <span className="col-type">{t('remote.colType')}</span>
                <span className="col-size">{t('remote.colSize')}</span>
                <span className="col-action" />
              </div>
              <div
                className="explorer-list"
                onClick={(event) => {
                  if (event.target === event.currentTarget) setSelectedPaths(new Set())
                }}
              >
                {!hasSelection && (
                  <div className="explorer-empty">{t('remote.selectFolderHint')}</div>
                )}
                {hasSelection && error && <div className="explorer-empty error">{error}</div>}
                {hasSelection && !error && !loading && entries.length === 0 && (
                  <div className="explorer-empty">{t('remote.emptyFolder')}</div>
                )}
                {entries.map((entry) => (
                  <ExplorerRow
                    key={entry.path}
                    entry={entry}
                    selected={selectedPaths.has(entry.path)}
                    downloading={downloading.has(entry.path)}
                    zipping={zipping}
                    contextMenu={contextItems(entry)}
                    onSelect={(event) => selectEntry(entry, event)}
                    onDoubleClick={() => handleDoubleClick(entry)}
                    onContextMenu={() => prepareContext(entry)}
                    onPointerEnter={() => queueHoverPrefetch(entry)}
                    onPointerLeave={cancelHoverPrefetch}
                    onPointerDown={(event) => {
                      if (event.button !== 0 || event.detail > 1) return
                      prefetchDrag(entry, selectedPaths.has(entry.path))
                    }}
                    onDragStart={startDrag(entry)}
                    onDownload={() => void downloadEntry(entry)}
                    onShowQr={() => void showQr(entry)}
                  />
                ))}
              </div>
            </>
          ) : (
            <div
              ref={gridRef}
              className="explorer-grid"
              style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}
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
              {!hasSelection && (
                <div className="explorer-empty">{t('remote.selectFolderHint')}</div>
              )}
              {hasSelection && error && <div className="explorer-empty error">{error}</div>}
              {hasSelection && !error && !loading && entries.length === 0 && (
                <div className="explorer-empty">{t('remote.emptyFolder')}</div>
              )}
              {entries.slice(0, visibleCount).map((entry) => (
                <ExplorerCard
                  key={entry.path}
                  entry={entry}
                  selected={cardSelected(entry.path)}
                  preparing={preparingPaths.has(entry.path)}
                  mediaUrl={mediaUrls[entry.path]}
                  mediaFailed={Boolean(mediaFailed[entry.path])}
                  contextMenu={contextItems(entry)}
                  onSelect={(event) => selectEntry(entry, event)}
                  onDoubleClick={() => handleDoubleClick(entry)}
                  onContextMenu={() => prepareContext(entry)}
                  onPointerEnter={() => queueHoverPrefetch(entry)}
                  onPointerLeave={cancelHoverPrefetch}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || event.detail > 1) return
                    prefetchDrag(entry, selectedPaths.has(entry.path))
                  }}
                  onDragStart={startDrag(entry)}
                  onMediaError={() =>
                    setMediaFailed((prev) => ({ ...prev, [entry.path]: true }))
                  }
                />
              ))}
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
          {hasSelection ? t('remote.itemCount', { count: entries.length }) : t('remote.selectFolderHint')}
          {hasSelection && totalSize > 0
            ? ` · ${t('remote.totalSize', { size: formatSize(totalSize) })}`
            : ''}
          {selectedPaths.size > 0
            ? ` · ${t('remote.selectedCount', { count: selectedPaths.size })}`
            : ''}
        </span>
        <div className="explorer-footer-actions">
          {viewMode === 'grid' && (
            <label className="explorer-columns" title={t('remote.fileColumns')}>
              <LayoutGrid size={13} />
              <input
                type="range"
                min={2}
                max={8}
                step={1}
                value={gridColumns}
                aria-label={t('remote.fileColumns')}
                onChange={(event) => setGridColumns(Number(event.target.value))}
              />
              <span>{gridColumns}</span>
            </label>
          )}
          <div className="explorer-queue">
            <TaskDock
              remoteTasks={remoteTasks}
              label={t('task.downloadTasks')}
              placement="up"
              onPause={onPauseDownload}
              onResume={onResumeDownload}
              onCancel={onCancelDownload}
              onDismiss={onDismissDownload}
            />
          </div>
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
