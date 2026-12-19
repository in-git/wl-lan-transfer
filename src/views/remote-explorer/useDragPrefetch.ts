import { useRef } from 'react'
import { api } from '../../lib/api'
import { toSelection } from './helpers'
import type { RemoteEntry, RemoteSelectionItem } from '../../types'

interface UseDragPrefetchOptions {
  peerId: string
  onPrepareDrag: (peerId: string, items: RemoteSelectionItem[]) => Promise<string[] | null>
}

/** 拖拽载荷准备：仅在拖拽/复制等明确操作时把远程文件准备成本地副本 */
export function useDragPrefetch({ peerId, onPrepareDrag }: UseDragPrefetchOptions) {
  /** 拖拽载荷缓存：key 为选中集合路径签名，value 为本地路径列表 */
  const dragCache = useRef<Record<string, string[]>>({})
  /** 正在准备的拖拽载荷，避免重复下载 */
  const dragPreparing = useRef<Record<string, Promise<string[] | null> | undefined>>({})

  const dragKey = (items: RemoteEntry[]) => items.map((item) => item.path).join('|')

  const allPathsExist = async (paths: string[]) => {
    const states = await Promise.all(paths.map((path) => api.fileExists(path)))
    return states.every(Boolean)
  }

  /** 拖拽/复制前准备本地副本，多选时整体准备，复用进行中的请求 */
  const prepareDrag = (items: RemoteEntry[]) => {
    const key = dragKey(items)
    const pending = dragPreparing.current[key]
    if (pending) return pending
    const promise = (async () => {
      const cached = dragCache.current[key]
      if (cached && (await allPathsExist(cached))) return cached
      if (cached) delete dragCache.current[key]
      const local = await onPrepareDrag(peerId, items.map(toSelection))
      if (local?.length) dragCache.current[key] = local
      return local
    })().finally(() => {
      delete dragPreparing.current[key]
    })
    dragPreparing.current[key] = promise
    return promise
  }

  return { prepareDrag }
}
