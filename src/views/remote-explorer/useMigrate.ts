import { useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import type { RemoteEntry } from '../../types'
import type {
  FailedGroup,
  MigrateControl,
  MigrateFile,
  MigrateProgress,
  MigrateResult,
} from './migrateTypes'

type MigrateDirection = 'download' | 'upload'

const safeFileName = (name: string) =>
  name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'file'

/** 安卓媒体库中的聚合虚拟目录，内容与其他相册重复，迁移时跳过 */
const VIRTUAL_ALL_IMAGES_PATH = 'media://images/all'

const migrateGroupKey = (file: MigrateFile) => file.groupKey
const migrateGroupName = (file: MigrateFile) => file.groupName || '根目录文件'

interface UseMigrateOptions {
  peerId: string
  roots: RemoteEntry[]
  listRemote: (path: string) => Promise<RemoteEntry[]>
  loading: boolean
  onToast: (text: string) => void
  onError: (message: string) => void
  onMigrateControl?: (control: MigrateControl | null) => void
  t: (key: string, vars?: Record<string, string | number>) => string
}

/** 一键迁移：双向目录树勾选、并发迁移进度、失败分组重试与外部触发器中转 */
export function useMigrate({
  peerId,
  roots,
  listRemote,
  loading,
  onToast,
  onError,
  onMigrateControl,
  t,
}: UseMigrateOptions) {
  const [migrateOpen, setMigrateOpen] = useState(false)
  const [migrateStage, setMigrateStage] = useState<'confirm' | 'migrating' | 'done'>('confirm')
  const [direction, setDirection] = useState<MigrateDirection>('download')
  const [localRoots, setLocalRoots] = useState<RemoteEntry[]>([])
  const [localRootsLoading, setLocalRootsLoading] = useState(false)
  const [migrateSelected, setMigrateSelected] = useState<Map<string, RemoteEntry>>(() => new Map())
  const [treeChildren, setTreeChildren] = useState<Record<string, RemoteEntry[]>>({})
  const [treeExpanded, setTreeExpanded] = useState<Set<string>>(new Set())
  const [treeLoading, setTreeLoading] = useState<Set<string>>(new Set())
  const [treeError, setTreeError] = useState('')
  const parentsRef = useRef<Map<string, string>>(new Map())
  const treeVersionRef = useRef(0)
  const [migrateTarget, setMigrateTarget] = useState('')
  const [migrateProgress, setMigrateProgress] = useState<MigrateProgress>({
    done: 0,
    total: 0,
    bytesDone: 0,
    bytesTotal: 0,
    folder: '',
  })
  const [migrateResult, setMigrateResult] = useState<MigrateResult | null>(null)
  const [migrateCancelling, setMigrateCancelling] = useState(false)
  const migrateCancelRef = useRef(false)
  const migrateRunRef = useRef(0)
  const migrateTriggerRef = useRef<() => void>(() => {})
  const migrating = migrateOpen && migrateStage === 'migrating'

  const resetSourceTree = (next: MigrateDirection) => {
    treeVersionRef.current += 1
    parentsRef.current = new Map()
    setTreeChildren({})
    setTreeExpanded(new Set())
    setTreeLoading(new Set())
    setTreeError('')
    setMigrateSelected(
      next === 'download' ? new Map(roots.map((node) => [node.path, node])) : new Map(),
    )
  }

  /** 本机目录树根列表（磁盘根目录） */
  const loadLocalSourceRoots = async () => {
    const version = treeVersionRef.current
    setLocalRootsLoading(true)
    setTreeError('')
    try {
      const list = await api.listLocalEntries(null)
      if (treeVersionRef.current !== version) return
      setLocalRoots(list)
    } catch (err) {
      if (treeVersionRef.current === version) setTreeError(String(err))
    } finally {
      if (treeVersionRef.current === version) setLocalRootsLoading(false)
    }
  }

  /** 懒加载目录树子项（文件夹和文件） */
  const loadNodeChildren = async (node: RemoteEntry) => {
    if (treeChildren[node.path] !== undefined || treeLoading.has(node.path)) return
    const version = treeVersionRef.current
    const currentDirection = direction
    setTreeLoading((prev) => new Set(prev).add(node.path))
    try {
      const raw =
        currentDirection === 'download'
          ? await listRemote(node.path)
          : await api.listLocalEntries(node.path)
      if (treeVersionRef.current !== version) return
      const list = raw.filter((entry) => entry.path !== VIRTUAL_ALL_IMAGES_PATH)
      list.forEach((child) => parentsRef.current.set(child.path, node.path))
      setTreeChildren((prev) => ({ ...prev, [node.path]: list }))
    } catch (err) {
      if (treeVersionRef.current === version) setTreeError(String(err))
    } finally {
      if (treeVersionRef.current === version) {
        setTreeLoading((prev) => {
          const next = new Set(prev)
          next.delete(node.path)
          return next
        })
      }
    }
  }

  /** 一键迁移：打开确认弹窗，默认勾选全部远程根目录 */
  const requestMigrateFolder = () => {
    if (migrating) return
    if (roots.length === 0) {
      onToast(t('ui.folderEmpty'))
      return
    }
    setDirection('download')
    setLocalRoots([])
    setLocalRootsLoading(false)
    resetSourceTree('download')
    setMigrateTarget('')
    setMigrateResult(null)
    setMigrateStage('confirm')
    setMigrateOpen(true)
  }

  migrateTriggerRef.current = requestMigrateFolder

  useEffect(() => {
    onMigrateControl?.({
      trigger: () => migrateTriggerRef.current(),
      disabled: loading || roots.length === 0,
      migrating,
    })
    return () => onMigrateControl?.(null)
  }, [onMigrateControl, loading, roots.length, migrating])

  /** 反转迁移方向：本机目录与远程目录位置互换，清空当前选择与目标 */
  const toggleMigrateDirection = () => {
    if (migrating) return
    const next: MigrateDirection = direction === 'download' ? 'upload' : 'download'
    resetSourceTree(next)
    setMigrateTarget('')
    setDirection(next)
    if (next === 'upload') {
      setLocalRoots([])
      void loadLocalSourceRoots()
    } else {
      setLocalRootsLoading(false)
    }
  }

  const toggleMigrateFolder = (node: RemoteEntry) => {
    setMigrateSelected((prev) => {
      const next = new Map(prev)
      if (next.has(node.path)) {
        next.delete(node.path)
        return next
      }
      for (const key of [...next.keys()]) {
        let parent = parentsRef.current.get(key)
        while (parent) {
          if (parent === node.path) {
            next.delete(key)
            break
          }
          parent = parentsRef.current.get(parent)
        }
      }
      next.set(node.path, node)
      return next
    })
  }

  const toggleAllMigrateFolders = () => {
    const currentRoots = direction === 'download' ? roots : localRoots
    const allSelected =
      currentRoots.length > 0 && currentRoots.every((node) => migrateSelected.has(node.path))
    setMigrateSelected(
      allSelected ? new Map() : new Map(currentRoots.map((node) => [node.path, node])),
    )
  }

  const toggleExpandMigrateFolder = (node: RemoteEntry) => {
    const open = treeExpanded.has(node.path)
    setTreeExpanded((prev) => {
      const next = new Set(prev)
      if (open) next.delete(node.path)
      else next.add(node.path)
      return next
    })
    if (!open) void loadNodeChildren(node)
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
    const mode = direction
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
    const targetBase = target.replace(/[\\/]+$/, '') || (target.startsWith('/') ? '' : target)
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
          if (mode === 'download') {
            const dir = [targetBase, ...file.relDir.split('/').filter(Boolean)].join(sep)
            await api.downloadRemoteAccessFileTo(
              peerId,
              file.path,
              `${dir}${sep}${safeFileName(file.name)}`,
              file.name,
              file.size,
            )
          } else {
            await api.uploadLocalFileToRemote(
              peerId,
              target,
              file.path,
              `${file.relDir}${file.name}`,
            )
          }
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

  const selectMigrateTarget = (path: string) => setMigrateTarget(path)

  /** 确定后把勾选目录的文件迁移到已选目标 */
  const confirmMigrateFolder = async () => {
    if (migrating || migrateSelected.size === 0 || !migrateTarget) return
    const groups = [...migrateSelected.values()].map((node) => ({
      key: node.path,
      name: node.name,
      path: node.path,
      isDir: node.isDir,
      size: node.size,
    }))
    let files: MigrateFile[]
    try {
      files =
        direction === 'download'
          ? await api.listRemoteMigrationFiles(peerId, groups)
          : await api.listLocalMigrationFiles(groups)
    } catch (err) {
      onError(String(err))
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

  const closeMigrate = () => setMigrateOpen(false)

  /** 远程目录树仅展示文件夹，供反向迁移选择目标目录 */
  const listRemoteFolders = async (path: string) =>
    (await listRemote(path)).filter(
      (entry) => entry.isDir && entry.path !== VIRTUAL_ALL_IMAGES_PATH,
    )

  const failedGroups: FailedGroup[] = (() => {
    const map = new Map<string, FailedGroup>()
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

  return {
    migrating,
    migrateOpen,
    migrateStage,
    migrateDirection: direction,
    migrateRoots: direction === 'download' ? roots : localRoots,
    migrateSourceRootsLoading: direction === 'upload' && localRootsLoading,
    migrateRemoteRoots: roots,
    listRemoteFolders,
    migrateSourceChildren: treeChildren,
    migrateSourceExpanded: treeExpanded,
    migrateSourceLoading: treeLoading,
    migrateSourceError: treeError,
    migrateSelected,
    migrateTarget,
    migrateProgress,
    migrateResult,
    migrateCancelling,
    failedGroups,
    migratePercent,
    requestMigrateFolder,
    handleMigrateOpenChange,
    toggleMigrateDirection,
    toggleMigrateFolder,
    toggleExpandMigrateFolder,
    toggleAllMigrateFolders,
    selectMigrateTarget,
    confirmMigrateFolder,
    retryMigrateFailed,
    cancelMigrate,
    closeMigrate,
  }
}

export type MigrateController = ReturnType<typeof useMigrate>
