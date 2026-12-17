import { useCallback, useEffect, useRef, useState } from 'react'

import { api } from '../lib/api'
import { listenShared as listen } from '../lib/tauriEvents'
import { useT } from '../i18n'
import type { TrashCleanupEvent } from '../types'

/**
 * 全局回收站文件删除队列：常驻于应用外壳，离开回收站也继续显示进度。
 * 事件驱动 queued/running 入队、done/canceled 出队；完成时回报结果文案。
 */
export function useTrashCleanupQueue(onToast: (text: string) => void) {
  const t = useT()
  const [tasks, setTasks] = useState<TrashCleanupEvent[]>([])
  const onToastRef = useRef(onToast)
  onToastRef.current = onToast
  const tRef = useRef(t)
  tRef.current = t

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
        onToastRef.current(tRef.current('ui.cleanupCanceledToast', { count: payload.deleted }))
      } else if (payload.failed > 0) {
        onToastRef.current(
          tRef.current('ui.cleanupFailedToast', {
            deleted: payload.deleted,
            failed: payload.failed,
          }),
        )
      } else {
        onToastRef.current(tRef.current('ui.cleanupDoneToast', { count: payload.deleted }))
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
