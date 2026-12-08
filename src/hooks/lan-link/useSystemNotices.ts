import { useCallback, useState } from 'react'

import type { SystemNotice } from '../../types'

/** 按设备归集的共享流程系统提示，居中展示在聊天流中 */
export function useSystemNotices() {
  const [systemNotices, setSystemNotices] = useState<Record<string, SystemNotice[]>>({})

  /** 向聊天流追加一条居中的共享流程提示 */
  const pushSystemNotice = useCallback((peerId: string, text: string) => {
    const notice: SystemNotice = {
      id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text,
      ts: Date.now(),
    }
    setSystemNotices((prev) => ({
      ...prev,
      [peerId]: [...(prev[peerId] ?? []), notice].slice(-50),
    }))
  }, [])

  /** 清空指定设备的系统提示 */
  const clearNotices = useCallback((peerId: string) => {
    setSystemNotices((prev) => {
      if (!(peerId in prev)) return prev
      const next = { ...prev }
      delete next[peerId]
      return next
    })
  }, [])

  return { systemNotices, pushSystemNotice, clearNotices }
}
