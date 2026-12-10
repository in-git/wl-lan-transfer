import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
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
  rootName,
  toSelection,
  type Crumb,
  type ExplorerLocation,
} from './helpers'
import { useDragPrefetch } from './useDragPrefetch'
import {
  useDirectoryTree,
  useExplorerHistory,
  useMediaPreviews,
} from './useExplorerData'
import { useMarqueeSelection } from './useMarqueeSelection'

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
  /** 通过根目录列表获取真实显示名（安卓为 content URI，需用对方返回的名称） */
  const [listedRoots, setListedRoots] = useState<RemoteEntry[] | null>(null)
  const [visibleCount, setVisibleCount] = useState(GRID_PAGE_SIZE)
  const [gridColumns, setGridColumns] = useState(8)
  const listingCache = useRef<Record<string, RemoteEntry[]>>({})
  const localCache = useRef<Record<string, string>>({})
  const anchorPath = useRef('')

  const {
    gridRef,
    marquee,
    marqueePaths,
    startMarquee,
    moveMarquee,
    endMarquee,
    clearMarquee,
    isMarqueeActive,
    suppressGridClickRef,
  } = useMarqueeSelection({ selectedPaths, setSelectedPaths })

  const fetchListing = async (path: string, enter = false) => {
    const cached = listingCache.current[path]
    if (!enter && path !== '' && cached) return cached
    const listing = await onList(peerId, path, enter)
    listingCache.current[path] = listing.entries
    return listing.entries
  }

  const loadPath = async (path: string, enter = false) => {
    setCurrentPath(path)
    setSelectedPaths(new Set())
    clearMarquee()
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

  const { crumbs, applyLocation, goBack, goForward, canBack, canForward } = useExplorerHistory({
    initialCrumbs: [{ name: t('remote.authorizedFolders'), path: '' }],
    onNavigate: (location, enter) => {
      void loadPath(location.path, enter)
    },
  })

  const { treeChildren, treeExpanded, treeLoading, toggleNode } = useDirectoryTree({
    fetchListing,
    crumbs,
    currentPath,
    onError: (message) => setError(message),
  })

  const { mediaUrls, mediaFailed, markMediaFailed } = useMediaPreviews({
    peerId,
    entries,
    onPreviewUrl,
  })

  const { preparingPaths, prepareDrag, prefetchDrag, queueHoverPrefetch, cancelHoverPrefetch } =
    useDragPrefetch({
      peerId,
      onPrepareDrag,
      isMarqueeActive,
    })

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

  const fallbackRoots: RemoteEntry[] = roots.map((path) => ({
    name: rootName(path),
    path,
    isDir: true,
    size: 0,
    modified: 0,
  }))
  const rootNodes = listedRoots ?? fallbackRoots

  const selectedEntries = entries.filter((entry) => selectedPaths.has(entry.path))
  const totalSize = entries.reduce((sum, entry) => sum + (entry.isDir ? 0 : entry.size), 0)

  const navigateTo = (nextCrumbs: Crumb[], enter = false) => {
    const path = nextCrumbs[nextCrumbs.length - 1]?.path ?? ''
    applyLocation({ crumbs: nextCrumbs, path }, true, enter)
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

  const prepareContext = (entry: RemoteEntry) => {
    if (!selectedPaths.has(entry.path)) {
      setSelectedPaths(new Set([entry.path]))
      anchorPath.current = entry.path
    }
  }

  /** 拖拽目标：选中的多个文件整体拖出，否则仅拖出当前文件 */
  const dragTargets = (entry: RemoteEntry) =>
    selectedPaths.has(entry.path) && selectedEntries.length > 1 ? selectedEntries : [entry]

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

  const prefetchOnPointerDown = (entry: RemoteEntry, event: { button: number; detail: number }) => {
    if (event.button !== 0 || event.detail > 1) return
    prefetchDrag(
      entry,
      selectedPaths.has(entry.path),
      selectedPaths.has(entry.path) && selectedEntries.length > 1,
    )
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
                    onPointerDown={(event) => prefetchOnPointerDown(entry, event)}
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
                  onPointerDown={(event) => prefetchOnPointerDown(entry, event)}
                  onDragStart={startDrag(entry)}
                  onMediaError={() => markMediaFailed(entry.path)}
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
