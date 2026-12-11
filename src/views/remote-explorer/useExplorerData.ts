import { useEffect, useRef, useState } from 'react'
import { isImageEntry, isVideoEntry } from './helpers'
import type { Crumb, ExplorerLocation } from './helpers'
import type { RemoteEntry } from '../../types'

interface UseExplorerHistoryOptions {
  /** 初始面包屑（根目录） */
  initialCrumbs: Crumb[]
  /** 位置变化时加载对应目录 */
  onNavigate: (location: ExplorerLocation, enter: boolean) => void
}

/** 远程目录浏览历史：面包屑 + 前进/后退 */
export function useExplorerHistory({ initialCrumbs, onNavigate }: UseExplorerHistoryOptions) {
  const [crumbs, setCrumbs] = useState<Crumb[]>(initialCrumbs)
  const historyRef = useRef<ExplorerLocation[]>([{ crumbs: initialCrumbs, path: '' }])
  const historyIndexRef = useRef(0)
  const [canBack, setCanBack] = useState(false)
  const [canForward, setCanForward] = useState(false)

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
    onNavigate(location, enter)
  }

  const goBack = () => {
    if (historyIndexRef.current <= 0) return
    historyIndexRef.current -= 1
    const location = historyRef.current[historyIndexRef.current]
    setCrumbs(location.crumbs)
    setCanBack(historyIndexRef.current > 0)
    setCanForward(true)
    onNavigate(location, false)
  }

  const goForward = () => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return
    historyIndexRef.current += 1
    const location = historyRef.current[historyIndexRef.current]
    setCrumbs(location.crumbs)
    setCanBack(true)
    setCanForward(historyIndexRef.current < historyRef.current.length - 1)
    onNavigate(location, false)
  }

  return { crumbs, applyLocation, goBack, goForward, canBack, canForward }
}

interface UseDirectoryTreeOptions {
  fetchListing: (path: string, enter?: boolean) => Promise<RemoteEntry[]>
  crumbs: Crumb[]
  currentPath: string
  onError: (message: string) => void
}

/** 左侧目录树：展开状态 + 子目录懒加载 + 主区域进入时自动同步展开 */
export function useDirectoryTree({ fetchListing, crumbs, currentPath, onError }: UseDirectoryTreeOptions) {
  const [treeChildren, setTreeChildren] = useState<Record<string, RemoteEntry[]>>({})
  const [treeExpanded, setTreeExpanded] = useState<Set<string>>(new Set())
  const [treeLoading, setTreeLoading] = useState<Set<string>>(new Set())
  const treeChildrenRef = useRef(treeChildren)
  treeChildrenRef.current = treeChildren
  const treeLoadingRef = useRef(treeLoading)
  treeLoadingRef.current = treeLoading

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

  /** 懒加载节点子目录：已加载或加载中则跳过 */
  const loadChildren = async (node: RemoteEntry) => {
    if (treeChildren[node.path] || treeLoading.has(node.path)) return
    setTreeLoading((prev) => new Set(prev).add(node.path))
    try {
      const list = await fetchListing(node.path)
      setTreeChildren((prev) => ({
        ...prev,
        [node.path]: list.filter((entry) => entry.isDir),
      }))
    } catch (err) {
      onError(String(err))
    } finally {
      setTreeLoading((prev) => {
        const next = new Set(prev)
        next.delete(node.path)
        return next
      })
    }
  }

  const toggleNode = (node: RemoteEntry) => {
    const open = treeExpanded.has(node.path)
    setTreeExpanded((prev) => {
      const next = new Set(prev)
      if (open) next.delete(node.path)
      else next.add(node.path)
      return next
    })
    if (!open) void loadChildren(node)
  }

  /** 单击行时展开（不折叠）并加载子目录，空目录的箭头随之隐藏 */
  const expandNode = (node: RemoteEntry) => {
    setTreeExpanded((prev) => {
      if (prev.has(node.path)) return prev
      const next = new Set(prev)
      next.add(node.path)
      return next
    })
    void loadChildren(node)
  }

  return { treeChildren, treeExpanded, treeLoading, toggleNode, expandNode }
}

interface UseMediaPreviewsOptions {
  peerId: string
  entries: RemoteEntry[]
  onPreviewUrl: (peerId: string, path: string) => Promise<string>
}

/** 当前目录内图片/视频的预览地址批量获取（含失败标记，按路径累积缓存） */
export function useMediaPreviews({ peerId, entries, onPreviewUrl }: UseMediaPreviewsOptions) {
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({})
  const [mediaFailed, setMediaFailed] = useState<Record<string, boolean>>({})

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

  const markMediaFailed = (path: string) => {
    setMediaFailed((prev) => ({ ...prev, [path]: true }))
  }

  return { mediaUrls, mediaFailed, markMediaFailed }
}
