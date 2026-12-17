import { useCallback, useEffect, useRef, useState } from 'react'

import { api } from '../lib/api'
import { listenShared as listen } from '../lib/tauriEvents'
import type { TrashCleanupEvent } from '../types'

/**
 * 全局回收站文件删除队列：常驻于应用外壳，离开回收站也继续显示进度。
 * 事件驱动 queued/running 入队、done/canceled 出队；完成时回报结果文案。
 */
export function useTrashCleanupQueue(onToast: (text: string) => void) {
  const [tasks, setTasks] = useState<TrashCleanupEvent[]>([])
  const onToastRef = useRef(onToast)
  onToastRef.current = onToast

  useEffect(() => {
    let off: (() => void) | null = null
    let alive = true

    void listen<TrashCleanupEvent>('trash-cleanup', ({ payload }) => {
      if (!alive) return
      if (payload.phase === 'queued' || payload.phase === 'running') {
        setTasks((prev) => {
          const index = prev.findIndex((item) => item.taskId === payload.taskId)
          if (index === -1) return [...prev, payload]
          const next = [...prev]
          next[index] = payload
          return next
        })
        return
      }
      setTasks((prev) => prev.filter((item) => item.taskId !== payload.taskId))
      if (payload.phase === 'canceled') {
        onToastRef.current(`已取消后台清理，本次已删除 ${payload.deleted} 个文件`)
      } else if (payload.failed > 0) {
        onToastRef.current(
          `后台清理完成：删除 ${payload.deleted} 个文件，${payload.failed} 个失败（可能被占用或已不存在）`,
        )
      } else {
        onToastRef.current(`后台清理完成，已删除 ${payload.deleted} 个文件`)
      }
    }).then((dispose) => {
      if (alive) off = dispose
      else dispose()
    })

    // 启动时还原：补上订阅建立前已入队、尚未完成的任务
    void api
      .getTrashCleanupQueue()
      .then((snapshot) => {
        if (!alive) return
        setTasks((prev) => {
          const known = new Set(prev.map((item) => item.taskId))
          return [...prev, ...snapshot.filter((item) => !known.has(item.taskId))]
        })
      })
      .catch(() => {})

    return () => {
      alive = false
      off?.()
    }
  }, [])

  const cancel = useCallback((taskId: string) => {
    void api.cancelTrashCleanup(taskId).catch(() => {})
  }, [])

  return { tasks, cancel }
}
