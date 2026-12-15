import { useEffect, useMemo, useRef, useState } from 'react'
import { inspectFilesChunked } from '../lib/api'

/**
 * 路径集合的轻量指纹（FNV-1a）。
 * 用数字代替 `paths.join('\0')`，避免上万路径每次渲染都拼出 MB 级字符串；
 * 内容不变则指纹不变，从而与 100ms 一次的传输进度刷新解耦。
 */
function pathsRevision(paths: string[]): number {
  let hash = 2166136261
  for (const path of paths) {
    for (let i = 0; i < path.length; i++) {
      hash ^= path.charCodeAt(i)
      hash = Math.imul(hash, 16777619)
    }
    // 路径间分隔符，避免 ["ab","c"] 与 ["a","bc"] 得到同一指纹
    hash ^= 0x2f
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** 批量检测聊天中的本地文件是否仍然存在，返回已失效的路径集合 */
export function useMissingFiles(paths: string[]): Set<string> {
  const [missing, setMissing] = useState<Set<string>>(new Set())
  const revision = useMemo(() => pathsRevision(paths), [paths])
  // effect 只在文件集合真正变化时重跑；用 ref 读取当次渲染的最新路径，避免闭包陈旧
  const pathsRef = useRef(paths)
  pathsRef.current = paths

  useEffect(() => {
    let alive = true
    const list = Array.from(new Set(pathsRef.current.filter((path) => path.length > 0)))
    if (!list.length) {
      setMissing(new Set())
      return
    }
    void inspectFilesChunked(list, () => alive).then((metas) => {
      if (!alive) return
      const missingPaths = new Set<string>()
      for (const meta of metas) {
        if (!meta.exists) missingPaths.add(meta.path)
      }
      setMissing(missingPaths)
    })
    return () => {
      alive = false
    }
  }, [revision])

  return missing
}
