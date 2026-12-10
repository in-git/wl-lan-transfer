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
    // 分片批量检测：一次 IPC 返回一批结果，避免上万文件逐个 invoke
    const CHUNK = 500
    const worker = async () => {
      while (alive && cursor < list.length) {
        const start = cursor
        cursor += CHUNK
        const chunk = list.slice(start, start + CHUNK)
        if (chunk.length === 0) break
        const metas = await api.inspectFiles(chunk).catch(() => [])
        if (!alive) return
        for (const meta of metas) {
          if (!meta.exists) missingPaths.add(meta.path)
        }
      }
    }
    const workers = Math.min(3, Math.max(1, Math.ceil(list.length / CHUNK)))
    void Promise.all(Array.from({ length: workers }, () => worker())).then(() => {
      if (alive) setMissing(new Set(missingPaths))
    })
    return () => {
      alive = false
    }
  }, [key])

  return missing
}
