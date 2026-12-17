import { useLayoutEffect, useState, type RefObject } from 'react'

export interface VirtualRange {
  start: number
  end: number
}

/** 按固定行高只渲染视口附近的行，列表和目录树共用 */
export function useVirtualRange(
  containerRef: RefObject<HTMLElement | null>,
  itemCount: number,
  rowHeight: number,
  overscan = 6,
  /** 容器挂载状态变化（如列表/网格切换）时重新测量 */
  revision?: unknown,
): VirtualRange {
  const [range, setRange] = useState<VirtualRange>(() => ({
    start: 0,
    end: Math.min(itemCount, 40),
  }))

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const viewport = el.clientHeight || 480
      const start = Math.max(0, Math.floor(el.scrollTop / rowHeight) - overscan)
      const end = Math.min(
        itemCount,
        Math.ceil((el.scrollTop + viewport) / rowHeight) + overscan,
      )
      setRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }))
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      observer?.disconnect()
    }
  }, [containerRef, itemCount, rowHeight, overscan, revision])

  return range
}
