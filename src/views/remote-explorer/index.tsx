import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { open as pickFiles } from '@tauri-apps/plugin-dialog'
import QrCodeModal from '../../components/QrCodeModal'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import type {
  RemoteDownloadEvent,
  RemoteEntry,
  RemoteListing,
  RemoteSelectionItem,
  RemoteUploadProgress,
} from '../../types'
import ExplorerCard from './ExplorerCard'
import ExplorerContextMenu from './ExplorerContextMenu'
import ExplorerFooter from './ExplorerFooter'
import ExplorerRow from './ExplorerRow'
import ExplorerToolbar from './ExplorerToolbar'
import ExplorerTree from './ExplorerTree'
import {
  rootName,
  sortByTime,
  toSelection,
  type Crumb,
  type TimeSortOrder,
} from './helpers'
import type { MigrateControl } from './migrateTypes'
import MigrateDialog from './MigrateDialog'
import { useDragPrefetch } from './useDragPrefetch'
import {
  useDirectoryTree,
  useExplorerHistory,
  useMediaPreviews,
} from './useExplorerData'
import { useMarqueeSelection } from './useMarqueeSelection'
import { useMigrate } from './useMigrate'
import { useVirtualRange } from './useVirtualRange'

export type { MigrateControl } from './migrateTypes'

const LIST_ROW_HEIGHT = 32
/** 网格自适应列宽参数，与 .remote-module .explorer-grid 的 minmax / gap / padding 保持一致 */
const GRID_MIN_COLUMN = 110
const GRID_MAX_COLUMN = 12
const GRID_GAP = 18
const GRID_PADDING = 20

interface RemoteExplorerProps {
  peerId: string
  peerName: string
  peerPlatform?: string
  roots: string[]
  onList: (peerId: string, path: string, enter?: boolean) => Promise<RemoteListing>
  onCurrentPathChange?: (path: string) => void
  uploadSignal?: { peerId: string; path: string; seq: number } | null
  remoteUploadProgress?: RemoteUploadProgress | null
  onPreviewUrl: (peerId: string, path: string) => Promise<string>
  onDownload: (peerId: string, path: string, name?: string, open?: boolean) => Promise<string | null>
  onStartDownload: (peerId: string, path: string, name?: string) => Promise<string | null>
  onStartSelectionDownload: (peerId: string, items: RemoteSelectionItem[]) => Promise<number>
  onZipDownload: (peerId: string, items: RemoteSelectionItem[]) => Promise<string | null>
  onPrepareDrag: (peerId: string, items: RemoteSelectionItem[]) => Promise<string[] | null>
  onOpenFile: (path: string) => void
  onOpenRemote: (peerId: string, entry: RemoteEntry) => Promise<string | null>
  onNativeDrag: (paths: string[]) => void
  onToast: (text: string) => void
  onSaveAs: (path: string, fileName?: string) => Promise<void>
  remoteTasks: RemoteDownloadEvent[]
  onPauseDownload: (id: string) => void
  onResumeDownload: (id: string) => void
  onCancelDownload: (id: string) => void
  onDismissDownload: (id: string) => void
  onMigrateControl?: (control: MigrateControl | null) => void
}

/** 资源管理器结构的远程文件浏览模块 */
export default function RemoteExplorer({
  peerId,
  peerName,
  peerPlatform,
  roots,
  onList,
  onCurrentPathChange,
  uploadSignal,
  remoteUploadProgress,
  onPreviewUrl,
  onDownload,
  onStartDownload,
  onStartSelectionDownload,
  onZipDownload,
  onPrepareDrag,
  onOpenFile,
  onOpenRemote,
  onNativeDrag,
  onToast,
  onSaveAs,
  remoteTasks,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onDismissDownload,
  onMigrateControl,
}: RemoteExplorerProps) {
  const t = useT()
  const [currentPath, setCurrentPath] = useState('')
  const [rawEntries, setRawEntries] = useState<RemoteEntry[]>([])
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set())
  const [hasSelection, setHasSelection] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState<Set<string>>(new Set())
  const [zipping, setZipping] = useState(false)
  const [queueing, setQueueing] = useState(false)
  const [savingAs, setSavingAs] = useState(false)
  const [uploading, setUploading] = useState(false)

  const [viewMode, setViewMode] = useState<'list' | 'grid'>('grid')
  const [sortOrder, setSortOrder] = useState<TimeSortOrder>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const sortedEntries = useMemo(() => sortByTime(rawEntries, sortOrder), [rawEntries, sortOrder])
  const keyword = searchQuery.trim().toLowerCase()
  const entries = useMemo(
    () =>
      keyword
        ? sortedEntries.filter((entry) => entry.name.toLowerCase().includes(keyword))
        : sortedEntries,
    [sortedEntries, keyword],
  )
  const [qrTarget, setQrTarget] = useState<{ path: string; title: string } | null>(null)
  /** 通过根目录列表获取真实显示名（安卓为 content URI，需用对方返回的名称） */
  const [listedRoots, setListedRoots] = useState<RemoteEntry[] | null>(null)
  const [gridWidth, setGridWidth] = useState(0)
  const listingCache = useRef<Record<string, RemoteEntry[]>>({})
  const pendingListings = useRef<Record<string, Promise<RemoteEntry[]>>>({})
  const localCache = useRef<Record<string, string>>({})
  const anchorPath = useRef('')
  const listRef = useRef<HTMLDivElement>(null)
  const currentPathRef = useRef('')
  currentPathRef.current = currentPath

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

  const listRange = useVirtualRange(listRef, entries.length, LIST_ROW_HEIGHT, 6, viewMode)
  const gridColumns =
    gridWidth > 0
      ? Math.min(
          GRID_MAX_COLUMN,
          Math.max(
            1,
            Math.floor(
              (gridWidth - GRID_PADDING * 2 + GRID_GAP) / (GRID_MIN_COLUMN + GRID_GAP),
            ),
          ),
        )
      : 1
  const gridRowCount = Math.ceil(entries.length / gridColumns)
  const gridCellWidth =
    gridWidth > 0
      ? Math.max(
          GRID_MIN_COLUMN,
          (gridWidth - GRID_PADDING * 2 - (gridColumns - 1) * GRID_GAP) / gridColumns,
        )
      : GRID_MIN_COLUMN
  const gridRowHeight = gridCellWidth + 68
  const gridRange = useVirtualRange(gridRef, gridRowCount, gridRowHeight, 3, viewMode)

  useEffect(() => {
    const el = gridRef.current
    if (!el) return
    const update = () => setGridWidth(el.clientWidth)
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [gridRef, viewMode])

  const fetchListing = (path: string, enter = false): Promise<RemoteEntry[]> => {
    const cached = listingCache.current[path]
    if (!enter && path !== '' && cached) return Promise.resolve(cached)
    const key = `${enter ? 'enter:' : ''}${path}`
    const pending = pendingListings.current[key]
    if (pending) return pending
    const request = onList(peerId, path, enter)
      .then((listing) => {
        listingCache.current[path] = listing.entries
        return listing.entries
      })
      .finally(() => {
        delete pendingListings.current[key]
      })
    pendingListings.current[key] = request
    return request
  }

  const loadPath = async (path: string, enter = false) => {
    setCurrentPath(path)
    onCurrentPathChange?.(path)
    setSelectedPaths(new Set())
    clearMarquee()
    setError('')
    setHasSelection(path !== '')
    if (!path) {
      setRawEntries([])
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      setRawEntries(await fetchListing(path, enter))
    } catch (err) {
      setRawEntries([])
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }

  const uploadSignalSeq = uploadSignal?.seq ?? 0
  useEffect(() => {
    if (!uploadSignal || uploadSignal.peerId !== peerId) return
    const target = uploadSignal.path
    if (!target || target !== currentPathRef.current) return
    delete listingCache.current[target]
    void loadPath(target)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadSignalSeq, peerId])

  const { crumbs, applyLocation, goBack, goForward, canBack, canForward } = useExplorerHistory({
    initialCrumbs: [{ name: t('remote.authorizedFolders'), path: '' }],
    onNavigate: (location, enter) => {
      setSearchOpen(false)
      setSearchQuery('')
      void loadPath(location.path, enter)
    },
  })

  const { treeChildren, treeExpanded, treeLoading, toggleNode, expandNode } = useDirectoryTree({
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

  const { prepareDrag } = useDragPrefetch({
    peerId,
    onPrepareDrag,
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

  const migrate = useMigrate({
    peerId,
    roots: rootNodes,
    listRemote: fetchListing,
    loading,
    onToast,
    onError: (message) => setError(message),
    onMigrateControl,
    t,
  })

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

  const toggleSort = () => {
    setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))
  }

  const uploadPaths = async (targetPath: string, paths: string[]) => {
    if (!targetPath || uploading) return
    setUploading(true)
    try {
      const result = await api.uploadRemoteAccessFiles(peerId, targetPath, paths)
      if (result.failed.length > 0) {
        onToast(
          t('remote.uploadPartial', {
            uploaded: result.uploaded,
            failed: result.failed.length,
          }),
        )
      } else if (result.uploaded === 0) {
        onToast(t('ui.folderEmpty'))
      } else {
        onToast(t('remote.uploadDone', { count: result.uploaded }))
      }
      if (result.uploaded > 0 && currentPathRef.current === targetPath) {
        delete listingCache.current[targetPath]
        void loadPath(targetPath)
      }
    } catch (err) {
      setError(String(err))
    } finally {
      setUploading(false)
    }
  }

  const uploadFiles = async () => {
    if (!currentPath || uploading) return
    try {
      const selected = await pickFiles({
        multiple: true,
        title: t('remote.uploadFiles'),
      })
      if (!selected) return
      const paths = Array.isArray(selected) ? selected : [selected]
      await uploadPaths(currentPath, paths)
    } catch (err) {
      setError(String(err))
    }
  }

  const uploadFolder = async () => {
    if (!currentPath || uploading) return
    try {
      const selected = await pickFiles({
        directory: true,
        multiple: false,
        title: t('remote.uploadFolder'),
      })
      if (typeof selected !== 'string') return
      await uploadPaths(currentPath, [selected])
    } catch (err) {
      setError(String(err))
    }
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
    expandNode(node)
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
    // 双击打开：size+modified 命中本地缓存直接打开，否则重新下载到 SharedFolder
    const local = await onOpenRemote(peerId, entry)
    if (local) onOpenFile(local)
  }

  /** 双击进入文件夹；文件用系统默认程序打开，可执行文件走共享安全确认弹窗 */
  const handleDoubleClick = (entry: RemoteEntry) => {
    if (entry.isDir) enterFolder(entry, true)
    else void openEntry(entry)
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

  const downloadSelection = async () => {
    if (zipping || queueing || selectedEntries.length === 0) return
    if (selectedEntries.length === 1 && !selectedEntries[0].isDir) {
      await downloadEntry(selectedEntries[0])
      return
    }
    // 多选/文件夹走下载队列：文件夹由后端递归展开，每个文件一条任务
    setQueueing(true)
    try {
      await onStartSelectionDownload(peerId, selectedEntries.map(toSelection))
    } finally {
      setQueueing(false)
    }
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

  /** 把选中项暂存到接收目录 tmp 并写入系统剪贴板，可在资源管理器中粘贴 */
  const copySelection = () => {
    if (isMarqueeActive() || selectedEntries.length === 0) return
    void onPrepareDrag(peerId, selectedEntries.map(toSelection))
      .then((local) => {
        if (!local?.length) return
        api.copyFilesToClipboard(local)
          .then(() => onToast(t('ui.copiedToast', { count: local.length })))
          .catch((err) => setError(String(err)))
      })
  }

  /** Ctrl+C / Ctrl+V 快捷键触发复制 */
  const copySelectionToClipboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
    const key = event.key.toLowerCase()
    if (key !== 'c' && key !== 'v') return
    if (selectedEntries.length === 0) return
    event.preventDefault()
    copySelection()
  }

  /** 另存为：单文件下载后选择位置；文件夹/多选打包 zip 后选择位置 */
  const saveSelectionAs = async () => {
    if (selectedPaths.size === 0 || savingAs) return
    setSavingAs(true)
    try {
      if (selectedEntries.length === 1 && !selectedEntries[0].isDir) {
        const entry = selectedEntries[0]
        const local = await ensureLocal(entry)
        if (!local) return
        await onSaveAs(local, entry.name)
        return
      }
      const zip = await onZipDownload(peerId, selectedEntries.map(toSelection))
      if (!zip) return
      await onSaveAs(zip, zip.split(/[\\/]/).pop() ?? 'archive.zip')
    } catch (err) {
      setError(String(err))
    } finally {
      setSavingAs(false)
    }
  }

  const contextItems = (entry: RemoteEntry) => {
    const targetItems =
      selectedPaths.has(entry.path) && selectedEntries.length > 1 ? selectedEntries : [entry]
    return (
      <ExplorerContextMenu
        entry={entry}
        zipping={zipping}
        onOpen={() => void openEntry(entry)}
        onDownload={() => void downloadEntry(entry)}
        onShowQr={() => void showQr(entry)}
        onZip={() => void zipEntries(targetItems)}
      />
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
        uploading={uploading}
        viewMode={viewMode}
        sortOrder={sortOrder}
        zipping={zipping || queueing}
        selectedCount={selectedEntries.length}
        singleFileSelected={
          selectedEntries.length === 1 && !selectedEntries[0].isDir
        }
        searchOpen={searchOpen}
        searchQuery={searchQuery}
        onBack={goBack}
        onForward={goForward}
        onRefresh={refresh}
        onToggleSort={toggleSort}
        onGoTo={goTo}
        onChangeView={setViewMode}
        onUploadFiles={() => void uploadFiles()}
        onUploadFolder={() => void uploadFolder()}
        onDownloadSelection={() => void downloadSelection()}
        onCopySelection={copySelection}
        onShareSelectionQr={() => void shareSelectionQr()}
        onOpenSearch={() => setSearchOpen(true)}
        onCloseSearch={() => {
          setSearchOpen(false)
          setSearchQuery('')
        }}
        onSearchQueryChange={setSearchQuery}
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
            <div
              ref={listRef}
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
                <div className="explorer-empty">
                  {keyword ? t('remote.noMatches') : t('remote.emptyFolder')}
                </div>
              )}
              <div
                style={{ height: listRange.start * LIST_ROW_HEIGHT }}
                aria-hidden="true"
              />
              {entries.slice(listRange.start, listRange.end).map((entry) => (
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
                  onDragStart={startDrag(entry)}
                  onDownload={() => void downloadEntry(entry)}
                  onShowQr={() => void showQr(entry)}
                />
              ))}
              <div
                style={{
                  height: Math.max(0, (entries.length - listRange.end) * LIST_ROW_HEIGHT),
                }}
                aria-hidden="true"
              />
            </div>
          ) : (
            <div
              ref={gridRef}
              className="explorer-grid"
              tabIndex={0}
              onKeyDown={copySelectionToClipboard}
              onPointerDown={startMarquee}
              onPointerMove={moveMarquee}
              onPointerUp={endMarquee}
              onPointerCancel={endMarquee}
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
                <div className="explorer-empty">
                  {keyword ? t('remote.noMatches') : t('remote.emptyFolder')}
                </div>
              )}
              <div
                style={{
                  gridColumn: '1 / -1',
                  height: gridRange.start * gridRowHeight,
                }}
                aria-hidden="true"
              />
              {entries
                .slice(gridRange.start * gridColumns, gridRange.end * gridColumns)
                .map((entry) => (
                <ExplorerCard
                  key={entry.path}
                  entry={entry}
                  selected={cardSelected(entry.path)}
                  mediaUrl={mediaUrls[entry.path]}
                  mediaFailed={Boolean(mediaFailed[entry.path])}
                  contextMenu={contextItems(entry)}
                  onSelect={(event) => selectEntry(entry, event)}
                  onDoubleClick={() => handleDoubleClick(entry)}
                  onContextMenu={() => prepareContext(entry)}
                  onDragStart={startDrag(entry)}
                    onMediaError={() => markMediaFailed(entry.path)}
                  />
                ))}
              <div
                style={{
                  gridColumn: '1 / -1',
                  height: Math.max(0, (gridRowCount - gridRange.end) * gridRowHeight),
                }}
                aria-hidden="true"
              />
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

      <ExplorerFooter
        uploadProgress={remoteUploadProgress}
        hasSelection={hasSelection}
        count={entries.length}
        totalSize={totalSize}
        selectedCount={selectedPaths.size}
        savingAs={savingAs}
        zipping={zipping}
        remoteTasks={remoteTasks}
        onSaveSelectionAs={() => void saveSelectionAs()}
        onPauseDownload={onPauseDownload}
        onResumeDownload={onResumeDownload}
        onCancelDownload={onCancelDownload}
        onDismissDownload={onDismissDownload}
      />

      <MigrateDialog
        migrate={migrate}
        peerName={peerName}
        peerPlatform={peerPlatform}
        onToast={onToast}
      />

      <QrCodeModal
        open={Boolean(qrTarget)}
        path={qrTarget?.path ?? null}
        title={qrTarget?.title ?? ''}
        onClose={() => setQrTarget(null)}
      />
    </div>
  )
}
