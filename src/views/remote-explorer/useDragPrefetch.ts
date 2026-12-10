import { useEffect, useRef, useState } from 'react'
import { toSelection } from './helpers'
import type { RemoteEntry, RemoteSelectionItem } from '../../types'

/** 未选中时仅对小于该体积的文件提前准备拖拽载荷 */
const DRAG_PREFETCH_LIMIT = 16 * 1024 * 1024

interface UseDragPrefetchOptions {
  peerId: string
  onPrepareDrag: (peerId: string, items: RemoteSelectionItem[]) => Promise<string[] | null>
  /** 框选进行中时暂停悬停预取 */
  isMarqueeActive: () => boolean
}

/** 拖拽载荷预取：按下/悬停时提前把远程文件准备成本地副本，保证拖拽手势可立即拖出 */
export function useDragPrefetch({ peerId, onPrepareDrag, isMarqueeActive }: UseDragPrefetchOptions) {
  /** 拖拽载荷缓存：key 为选中集合路径签名，value 为本地路径列表 */
  const dragCache = useRef<Record<string, string[]>>({})
  /** 正在准备的拖拽载荷，避免重复下载 */
  const dragPreparing = useRef<Record<string, Promise<string[] | null> | undefined>>({})
  /** 悬停预取定时器：拖拽手势开始前先把文件准备好 */
  const hoverPrefetchTimer = useRef(0)
  /** 正在准备本地副本的文件，用于显示准备状态 */
  const [preparingPaths, setPreparingPaths] = useState<Set<string>>(new Set())

  useEffect(() => () => window.clearTimeout(hoverPrefetchTimer.current), [])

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

  /** 按下时提前准备拖拽载荷，让拖拽手势更快响应 */
  const prefetchDrag = (entry: RemoteEntry, selected: boolean, multiSelected: boolean) => {
    // 多选拖拽涉及打包下载，等 dragstart 时再准备，避免按下即触发大量下载
    if (selected && multiSelected) return
    if (dragPreparing.current[dragKey([entry])]) return
    if (!selected && (entry.isDir || entry.size > DRAG_PREFETCH_LIMIT)) return
    void prepareDrag([entry])
  }

  /** 悬停片刻即预取，保证 dragstart 时本地副本已就绪 */
  const queueHoverPrefetch = (entry: RemoteEntry) => {
    window.clearTimeout(hoverPrefetchTimer.current)
    if (isMarqueeActive() || dragCache.current[dragKey([entry])]) return
    hoverPrefetchTimer.current = window.setTimeout(() => {
      prefetchDrag(entry, false, false)
    }, 150)
  }

  const cancelHoverPrefetch = () => {
    window.clearTimeout(hoverPrefetchTimer.current)
  }

  return { preparingPaths, prepareDrag, prefetchDrag, queueHoverPrefetch, cancelHoverPrefetch }
}
