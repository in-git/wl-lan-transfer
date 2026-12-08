import { useEffect, useState } from 'react'
import { api } from '../lib/api'

/** 批量检测聊天中的本地文件是否仍然存在，返回已失效的路径集合 */
export function useMissingFiles(paths: string[]): Set<string> {
  const [missing, setMissing] = useState<Set<string>>(new Set())
  const unique = Array.from(new Set(paths.filter((path) => path.length > 0)))
  const key = unique.join('\u0000')

  useEffect(() => {
    let alive = true
    if (!key) {
      setMissing(new Set())
      return
    }
    const list = key.split('\u0000')
    const missingPaths = new Set<string>()
    let cursor = 0
    // 限制并发，避免收藏文件很多时同时发起大量 IPC 检测造成卡顿
    const worker = async () => {
      while (alive && cursor < list.length) {
        const path = list[cursor]
        cursor += 1
        const exists = await api.fileExists(path).catch(() => false)
        if (!exists) missingPaths.add(path)
      }
    }
    void Promise.all(
      Array.from({ length: Math.min(6, list.length) }, () => worker()),
    ).then(() => {
      if (alive) setMissing(new Set(missingPaths))
    })
    return () => {
      alive = false
    }
  }, [key])

  return missing
}
