import { useEffect, useRef, useState } from 'react'
import { open as pickDirectory } from '@tauri-apps/plugin-dialog'
import { api } from '../../lib/api'
import type { RemoteEntry } from '../../types'
import type {
  FailedGroup,
  MigrateControl,
  MigrateFile,
  MigrateGroup,
  MigrateProgress,
  MigrateResult,
} from './migrateTypes'

const safeFileName = (name: string) =>
  name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'file'

/** 安卓媒体库中的聚合虚拟目录，内容与其他相册重复，迁移时跳过 */
const VIRTUAL_ALL_IMAGES_PATH = 'media://images/all'

const migrateGroupKey = (file: MigrateFile) => file.groupKey
const migrateGroupName = (file: MigrateFile) => file.groupName || '根目录文件'

interface UseMigrateOptions {
  peerId: string
  entries: RemoteEntry[]
  loading: boolean
  onToast: (text: string) => void
  onError: (message: string) => void
  onMigrateControl?: (control: MigrateControl | null) => void
  t: (key: string, vars?: Record<string, string | number>) => string
}

/** 一键迁移：分组确认、并发迁移进度、失败分组重试与外部触发器中转 */
export function useMigrate({
  peerId,
  entries,
  loading,
  onToast,
  onError,
  onMigrateControl,
  t,
}: UseMigrateOptions) {
  const [migrateOpen, setMigrateOpen] = useState(false)
  const [migrateStage, setMigrateStage] = useState<'confirm' | 'migrating' | 'done'>('confirm')
  const [migrateGroups, setMigrateGroups] = useState<MigrateGroup[]>([])
  const [migrateSelected, setMigrateSelected] = useState<Set<string>>(new Set())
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

  const migrateSelectedSize = migrateGroups.reduce(
    (sum, group) => sum + (migrateSelected.has(group.key) ? group.size : 0),
    0,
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
    migrateGroups,
    migrateSelected,
    migrateTarget,
    migrateProgress,
    migrateResult,
    migrateCancelling,
    migrateSelectedSize,
    failedGroups,
    migratePercent,
    requestMigrateFolder,
    handleMigrateOpenChange,
    toggleMigrateGroup,
    toggleAllMigrateGroups,
    pickMigrateTarget,
    confirmMigrateFolder,
    retryMigrateFailed,
    cancelMigrate,
    closeMigrate,
  }
}

export type MigrateController = ReturnType<typeof useMigrate>
