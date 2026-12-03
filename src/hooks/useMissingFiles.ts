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
    void Promise.all(
      list.map(async (path) => {
        const exists = await api.fileExists(path).catch(() => false)
        return [path, exists] as const
      }),
    ).then((entries) => {
      if (!alive) return
      setMissing(new Set(entries.filter(([, exists]) => !exists).map(([path]) => path)))
    })
    return () => {
      alive = false
    }
  }, [key])

  return missing
}
