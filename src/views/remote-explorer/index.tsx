import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { open as pickDirectory } from '@tauri-apps/plugin-dialog'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Folder,
  FolderInput,
  FolderOpen,
  LayoutGrid,
  Loader2,
  Minus,
  Monitor,
  Package,
  QrCode,
  RotateCw,
  Save,
} from 'lucide-react'
import { Button } from '../../components/ui/button'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '../../components/ui/context-menu'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import QrCodeModal from '../../components/QrCodeModal'
import { TaskDock } from '../../components/TaskDock'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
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
import { useVirtualRange } from './useVirtualRange'

const safeFileName = (name: string) =>
  name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'file'

/** 安卓媒体库中的聚合虚拟目录，内容与其他相册重复，迁移时跳过 */
const VIRTUAL_ALL_IMAGES_PATH = 'media://images/all'
const LIST_ROW_HEIGHT = 32
const TREE_ROW_HEIGHT = 38

interface MigrateFile {
  path: string
  name: string
  relDir: string
  size: number
  groupKey: string
  groupName: string
}

interface MigrateGroup {
  key: string
  name: string
  size: number
  childCount?: number
  entryPath?: string
  files: MigrateFile[]
}

const migrateGroupKey = (file: MigrateFile) => file.groupKey
const migrateGroupName = (file: MigrateFile) => file.groupName || '根目录文件'

export interface MigrateControl {
  trigger: () => void
  disabled: boolean
  migrating: boolean
}

interface RemoteExplorerProps {
  peerId: string
  peerName: string
  roots: string[]
  onList: (peerId: string, path: string, enter?: boolean) => Promise<RemoteListing>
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
  roots,
  onList,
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
  const [entries, setEntries] = useState<RemoteEntry[]>([])
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set())
  const [hasSelection, setHasSelection] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState<Set<string>>(new Set())
  const [zipping, setZipping] = useState(false)
  const [queueing, setQueueing] = useState(false)
  const [savingAs, setSavingAs] = useState(false)
  const [migrateOpen, setMigrateOpen] = useState(false)
  const [migrateStage, setMigrateStage] = useState<'confirm' | 'migrating' | 'done'>('confirm')
  const [migrateGroups, setMigrateGroups] = useState<MigrateGroup[]>([])
  const [migrateSelected, setMigrateSelected] = useState<Set<string>>(new Set())
  const [migrateTarget, setMigrateTarget] = useState('')
  const [migrateProgress, setMigrateProgress] = useState({
    done: 0,
    total: 0,
    bytesDone: 0,
    bytesTotal: 0,
    folder: '',
  })
  const [migrateResult, setMigrateResult] = useState<{
    migrated: number
    failed: MigrateFile[]
    elapsedMs: number
  } | null>(null)
  const [migrateCancelling, setMigrateCancelling] = useState(false)
  const migrateCancelRef = useRef(false)
  const migrateRunRef = useRef(0)
  const migrateTriggerRef = useRef<() => void>(() => {})
  const migrating = migrateOpen && migrateStage === 'migrating'
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('grid')
  const [qrTarget, setQrTarget] = useState<{ path: string; title: string } | null>(null)
  /** 通过根目录列表获取真实显示名（安卓为 content URI，需用对方返回的名称） */
  const [listedRoots, setListedRoots] = useState<RemoteEntry[] | null>(null)
  const [gridColumns, setGridColumns] = useState(8)
  const [gridWidth, setGridWidth] = useState(0)
  const listingCache = useRef<Record<string, RemoteEntry[]>>({})
  const pendingListings = useRef<Record<string, Promise<RemoteEntry[]>>>({})
  const localCache = useRef<Record<string, string>>({})
  const anchorPath = useRef('')
  const listRef = useRef<HTMLDivElement>(null)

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
  const gridRowCount = Math.ceil(entries.length / gridColumns)
  const gridCellWidth =
    gridWidth > 0
      ? Math.max(72, (gridWidth - 40 - (gridColumns - 1) * 18) / gridColumns)
      : 148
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
    setSelectedPaths(new Set())
    clearMarquee()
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

  const { prepareDrag, prefetchDrag, queueHoverPrefetch, cancelHoverPrefetch } =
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

  /** 弹窗打开时只用当前已加载的目录项生成分组，不发列表请求 */
  const collectMigrateGroups = (): MigrateGroup[] => {
    const groups: MigrateGroup[] = []
    const rootFiles: MigrateFile[] = []
    const seen = new Set<string>()
    for (const [index, entry] of entries.entries()) {
      if (!entry.isDir) {
        rootFiles.push({
          path: entry.path,
          name: entry.name,
          relDir: '',
          size: entry.size,
          groupKey: '',
          groupName: '根目录文件',
        })
        continue
      }
      if (entry.path === VIRTUAL_ALL_IMAGES_PATH) continue
      const key = entry.path || `${safeFileName(entry.name)}#${index}`
      if (seen.has(key)) continue
      seen.add(key)
      groups.push({
        key,
        name: entry.name,
        size: entry.size,
        childCount: entry.childCount,
        entryPath: entry.path,
        files: [],
      })
    }
    if (rootFiles.length > 0) {
      groups.unshift({
        key: '',
        name: '根目录文件',
        size: rootFiles.reduce((sum, file) => sum + file.size, 0),
        files: rootFiles,
      })
    }
    return groups
  }

  /** 确定后一次取回勾选目录的全部待迁移文件 */
  const collectMigrateFiles = async (groups: MigrateGroup[]): Promise<MigrateFile[]> => {
    const rootFiles = groups
      .filter((group) => !group.entryPath)
      .flatMap((group) => group.files)
    const dirGroups = groups
      .filter((group) => group.entryPath)
      .map((group) => ({
        key: group.key,
        name: group.name,
        path: group.entryPath ?? '',
      }))
    const remoteFiles: MigrateFile[] =
      dirGroups.length > 0
        ? await api.listRemoteMigrationFiles(peerId, dirGroups)
        : []
    return [...rootFiles, ...remoteFiles]
  }

  /** 一键迁移：展示分组清单供勾选确认 */
  const requestMigrateFolder = () => {
    if (migrating) return
    const groups = collectMigrateGroups()
    if (groups.length === 0) {
      onToast(t('ui.folderEmpty'))
      return
    }
    setMigrateGroups(groups)
    setMigrateSelected(new Set(groups.map((group) => group.key)))
    setMigrateTarget('')
    setMigrateResult(null)
    setMigrateStage('confirm')
    setMigrateOpen(true)
  }

  migrateTriggerRef.current = requestMigrateFolder

  useEffect(() => {
    onMigrateControl?.({
      trigger: () => migrateTriggerRef.current(),
      disabled: loading || entries.length === 0,
      migrating,
    })
    return () => onMigrateControl?.(null)
  }, [onMigrateControl, loading, entries.length, migrating])

  const toggleMigrateGroup = (key: string) => {
    setMigrateSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleAllMigrateGroups = () => {
    if (migrateSelected.size === migrateGroups.length) {
      setMigrateSelected(new Set())
    } else {
      setMigrateSelected(new Set(migrateGroups.map((group) => group.key)))
    }
  }

  const handleMigrateOpenChange = (open: boolean) => {
    if (open) return
    if (migrateStage === 'migrating') return
    setMigrateOpen(false)
  }

  const runMigrate = async (
    files: MigrateFile[],
    target: string,
    base: { migrated: number; elapsedMs: number },
  ) => {
    const runId = migrateRunRef.current + 1
    migrateRunRef.current = runId
    migrateCancelRef.current = false
    setMigrateCancelling(false)
    const startedAt = Date.now()
    const bytesTotal = files.reduce((sum, file) => sum + file.size, 0)
    setMigrateStage('migrating')
    setMigrateProgress({
      done: 0,
      total: files.length,
      bytesDone: 0,
      bytesTotal,
      folder: files[0] ? migrateGroupName(files[0]) : '',
    })
    const sep = target.includes('\\') && !target.includes('/') ? '\\' : '/'
    let migrated = base.migrated
    let done = 0
    let bytesDone = 0
    let nextIndex = 0
    const failed: MigrateFile[] = []
    const processed = new Set<number>()
    const worker = async () => {
      while (true) {
        if (migrateCancelRef.current || migrateRunRef.current !== runId) return
        const index = nextIndex
        nextIndex += 1
        if (index >= files.length) return
        const file = files[index]
        try {
          const dir = [target, ...file.relDir.split('/').filter(Boolean)].join(sep)
          await api.downloadRemoteAccessFileTo(
            peerId,
            file.path,
            `${dir}${sep}${safeFileName(file.name)}`,
            file.name,
            file.size,
          )
          migrated += 1
        } catch {
          failed.push(file)
        }
        processed.add(index)
        done += 1
        bytesDone += file.size
        if (migrateRunRef.current !== runId) return
        setMigrateProgress({
          done,
          total: files.length,
          bytesDone,
          bytesTotal,
          folder: migrateGroupName(file),
        })
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(6, files.length) }, () => worker()),
    )
    if (migrateRunRef.current !== runId) return
    files.forEach((file, index) => {
      if (!processed.has(index)) failed.push(file)
    })
    setMigrateCancelling(false)
    setMigrateResult({
      migrated,
      failed,
      elapsedMs: base.elapsedMs + Math.max(0, Date.now() - startedAt),
    })
    setMigrateStage('done')
  }

  /** 选择输出目标文件夹 */
  const pickMigrateTarget = async () => {
    try {
      const selected = await pickDirectory({
        directory: true,
        multiple: false,
        title: '选择输出目标文件夹',
      })
      if (typeof selected !== 'string') return
      setMigrateTarget(selected.replace(/[\\/]+$/, ''))
    } catch (err) {
      onToast(String(err))
    }
  }

  /** 确定后把勾选的文件另存到已选目标 */
  const confirmMigrateFolder = async () => {
    if (migrating || migrateSelected.size === 0 || !migrateTarget) return
    const selectedGroups = migrateGroups.filter((group) => migrateSelected.has(group.key))
    let files: MigrateFile[]
    try {
      files = await collectMigrateFiles(selectedGroups)
    } catch (err) {
      setError(String(err))
      return
    }
    if (files.length === 0) {
      onToast(t('ui.folderEmpty'))
      return
    }
    void runMigrate(files, migrateTarget, { migrated: 0, elapsedMs: 0 })
  }

  const retryMigrateFailed = (groupKey?: string) => {
    if (!migrateResult || migrateStage === 'migrating' || !migrateTarget) return
    const files = migrateResult.failed.filter(
      (file) => groupKey === undefined || migrateGroupKey(file) === groupKey,
    )
    if (files.length === 0) return
    void runMigrate(files, migrateTarget, {
      migrated: migrateResult.migrated,
      elapsedMs: migrateResult.elapsedMs,
    })
  }

  const cancelMigrate = () => {
    migrateCancelRef.current = true
    setMigrateCancelling(true)
  }

  const migrateSelectedSize = migrateGroups.reduce(
    (sum, group) => sum + (migrateSelected.has(group.key) ? group.size : 0),
    0,
  )

  const failedGroups = (() => {
    const map = new Map<string, { key: string; name: string; size: number }>()
    for (const file of migrateResult?.failed ?? []) {
      const key = migrateGroupKey(file)
      const group = map.get(key)
      if (group) group.size += file.size
      else map.set(key, { key, name: migrateGroupName(file), size: file.size })
    }
    return [...map.values()]
  })()

  const migratePercent =
    migrateProgress.bytesTotal > 0
      ? Math.min(100, Math.round((migrateProgress.bytesDone / migrateProgress.bytesTotal) * 100))
      : migrateProgress.total > 0
        ? Math.round((migrateProgress.done / migrateProgress.total) * 100)
        : 0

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
        zipping={zipping || queueing}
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
        onCopySelection={copySelection}
        onShareSelectionQr={() => void shareSelectionQr()}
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
                  <div className="explorer-empty">{t('remote.emptyFolder')}</div>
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
                    onPointerEnter={() => queueHoverPrefetch(entry)}
                    onPointerLeave={cancelHoverPrefetch}
                    onPointerDown={(event) => prefetchOnPointerDown(entry, event)}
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
            </>
          ) : (
            <div
              ref={gridRef}
              className="explorer-grid"
              style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}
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
                <div className="explorer-empty">{t('remote.emptyFolder')}</div>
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
                  onPointerEnter={() => queueHoverPrefetch(entry)}
                  onPointerLeave={cancelHoverPrefetch}
                  onPointerDown={(event) => prefetchOnPointerDown(entry, event)}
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
          <button
            type="button"
            className="explorer-tool"
            aria-label={t('ui.saveAs')}
            title={t('ui.saveAs')}
            disabled={selectedPaths.size === 0 || savingAs || zipping}
            onClick={() => void saveSelectionAs()}
          >
            {savingAs || zipping ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
          </button>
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
        </div>
      </div>

      <Dialog open={migrateOpen} onOpenChange={handleMigrateOpenChange}>
        <DialogContent
          aria-describedby={undefined}
          tabIndex={-1}
          hideClose={migrateStage === 'migrating'}
          className="migrate-dialog"
        >
          {migrateStage === 'confirm' && (
            <>
              <header className="migrate-head">
                <div className="migrate-title">
                  <span className="migrate-badge blue">
                    <FolderInput size={20} />
                  </span>
                  <DialogTitle className="migrate-title-text">一键迁移</DialogTitle>
                </div>
              </header>
              <div className="migrate-body">
                <div className="migrate-group">
                  <div className="migrate-row">
                    <span className="migrate-label">来源</span>
                    <div className="migrate-value">
                      <Monitor size={16} />
                      <span className="migrate-main">{peerName}</span>
                      <span className="migrate-slash">/</span>
                      <span className="migrate-sub">{crumbs[crumbs.length - 1]?.name}</span>
                    </div>
                  </div>
                  <div className="migrate-row">
                    <span className="migrate-label migrate-label-wide">选择目录</span>
                    <input
                      className="migrate-target-input"
                      value={migrateTarget}
                      placeholder="未选择"
                      aria-label="输出目标文件夹"
                      readOnly
                    />
                    <Button
                      variant="outline"
                      className="migrate-target-btn"
                      onClick={() => void pickMigrateTarget()}
                    >
                      <FolderOpen size={13} />
                      选择
                    </Button>
                  </div>
                </div>
                <div className="migrate-summary">
                  <span>
                    已选 {migrateSelected.size} / {migrateGroups.length} 个文件夹
                  </span>
                  <i className="migrate-dot" />
                  <span>{formatSize(migrateSelectedSize)}</span>
                </div>
                <div className="migrate-folders">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={
                      migrateSelected.size === 0
                        ? false
                        : migrateSelected.size === migrateGroups.length
                          ? true
                          : 'mixed'
                    }
                    className="migrate-folders-head"
                    onClick={toggleAllMigrateGroups}
                  >
                    <span
                      className={`migrate-check${
                        migrateSelected.size === migrateGroups.length
                          ? ' is-checked'
                          : migrateSelected.size > 0
                            ? ' is-mixed'
                            : ''
                      }`}
                    >
                      {migrateSelected.size === migrateGroups.length ? (
                        <Check size={12} strokeWidth={3} />
                      ) : migrateSelected.size > 0 ? (
                        <Minus size={12} strokeWidth={3} />
                      ) : null}
                    </span>
                    <span>全选</span>
                    <span className="migrate-folders-count">已选 {migrateSelected.size} 项</span>
                  </button>
                  <ul>
                    {migrateGroups.map((group) => {
                      const checked = migrateSelected.has(group.key)
                      return (
                        <li key={group.key}>
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            className="migrate-folder-row"
                            onClick={() => toggleMigrateGroup(group.key)}
                          >
                            <span className={`migrate-check${checked ? ' is-checked' : ''}`}>
                              {checked && <Check size={12} strokeWidth={3} />}
                            </span>
                            <span className="migrate-folder-ic">
                              <Folder size={13} />
                            </span>
                            <span className="migrate-folder-name">{group.name}</span>
                            <span className="migrate-folder-size">
                              {group.childCount !== undefined && group.childCount >= 0
                                ? t('remote.itemCount', { count: group.childCount })
                                : formatSize(group.size)}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </div>
              <footer className="migrate-foot">
                <Button
                  variant="outline"
                  className="migrate-btn"
                  onClick={() => setMigrateOpen(false)}
                >
                  取消
                </Button>
                <Button
                  variant="default"
                  className="migrate-btn migrate-btn-primary"
                  disabled={migrateSelected.size === 0 || !migrateTarget}
                  onClick={() => void confirmMigrateFolder()}
                >
                  确定
                </Button>
              </footer>
            </>
          )}

          {migrateStage === 'migrating' && (
            <>
              <header className="migrate-head">
                <div className="migrate-title">
                  <span className="migrate-badge blue">
                    <FolderInput size={20} />
                  </span>
                  <DialogTitle className="migrate-title-text">正在迁移</DialogTitle>
                </div>
              </header>
              <div className="migrate-body">
                <div className="migrate-group">
                  <div className="migrate-row">
                    <span className="migrate-label">保存到</span>
                    <div className="migrate-value">
                      <Folder size={16} className="migrate-folder-accent" />
                      <span className="migrate-main">{migrateTarget}</span>
                    </div>
                  </div>
                </div>
                <div className="migrate-progress">
                  <div className="migrate-progress-top">
                    <span className="migrate-progress-label">
                      第{' '}
                      <b>
                        {migrateProgress.done} / {migrateProgress.total}
                      </b>{' '}
                      个文件
                    </span>
                    <span className="migrate-progress-pct">{migratePercent}%</span>
                  </div>
                  <div className="migrate-bar">
                    <span style={{ width: `${migratePercent}%` }} />
                  </div>
                  <div className="migrate-progress-bottom">
                    <span className="migrate-progress-folder">
                      <span className="migrate-folder-ic">
                        <Folder size={11} />
                      </span>
                      {migrateProgress.folder}
                    </span>
                    <span className="migrate-progress-bytes">
                      {formatSize(migrateProgress.bytesDone)} /{' '}
                      {formatSize(migrateProgress.bytesTotal)}
                    </span>
                  </div>
                </div>
              </div>
              <footer className="migrate-foot">
                <Button
                  variant="outline"
                  className="migrate-btn"
                  disabled={migrateCancelling}
                  onClick={cancelMigrate}
                >
                  {migrateCancelling ? '正在取消…' : '取消迁移'}
                </Button>
              </footer>
            </>
          )}

          {migrateStage === 'done' && migrateResult && (
            <>
              <header className="migrate-head">
                <div className="migrate-title">
                  <span className={`migrate-badge ${failedGroups.length > 0 ? 'orange' : 'green'}`}>
                    {failedGroups.length > 0 ? <AlertCircle size={20} /> : <CheckCircle2 size={20} />}
                  </span>
                  <DialogTitle className="migrate-title-text">迁移完成</DialogTitle>
                </div>
              </header>
              <div className="migrate-body">
                <div className="migrate-summary">
                  <span className="migrate-stat ok">
                    <CheckCircle2 size={13} />
                    已迁移 {migrateResult.migrated} 个
                  </span>
                  {migrateResult.failed.length > 0 && (
                    <>
                      <i className="migrate-dot" />
                      <span className="migrate-stat bad">
                        <AlertCircle size={13} />
                        失败 {migrateResult.failed.length} 个
                      </span>
                    </>
                  )}
                  <i className="migrate-dot" />
                  <span>用时 {Math.max(1, Math.round(migrateResult.elapsedMs / 1000))} 秒</span>
                </div>
                <div className="migrate-group">
                  <div className="migrate-row">
                    <span className="migrate-label">保存到</span>
                    <div className="migrate-value">
                      <Folder size={16} className="migrate-folder-accent" />
                      <span className="migrate-main">{migrateTarget}</span>
                    </div>
                  </div>
                </div>
                {failedGroups.length > 0 && (
                  <div className="migrate-failed">
                    <div className="migrate-failed-head">
                      <span>未完成</span>
                      <span>{failedGroups.length}</span>
                    </div>
                    {failedGroups.map((group) => (
                      <div className="migrate-failed-row" key={group.key}>
                        <span className="migrate-folder-ic">
                          <Folder size={13} />
                        </span>
                        <span className="migrate-folder-name">{group.name}</span>
                        <span className="migrate-folder-size">{formatSize(group.size)}</span>
                        <Button
                          variant="outline"
                          size="sm"
                          className="migrate-retry-btn"
                          onClick={() => retryMigrateFailed(group.key)}
                        >
                          <RotateCw size={12} />
                          重试
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <footer className="migrate-foot">
                <Button
                  variant="outline"
                  className="migrate-btn"
                  onClick={() =>
                    void api.openPath(migrateTarget).catch((err) => onToast(String(err)))
                  }
                >
                  <FolderOpen size={14} />
                  打开文件夹
                </Button>
                <Button
                  variant="default"
                  className="migrate-btn migrate-btn-primary"
                  onClick={() => setMigrateOpen(false)}
                >
                  完成
                </Button>
              </footer>
            </>
          )}
        </DialogContent>
      </Dialog>

      <QrCodeModal
        open={Boolean(qrTarget)}
        path={qrTarget?.path ?? null}
        title={qrTarget?.title ?? ''}
        onClose={() => setQrTarget(null)}
      />
    </div>
  )
}
