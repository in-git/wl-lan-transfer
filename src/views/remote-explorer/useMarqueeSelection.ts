import {
  useRef,
  useState,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
} from 'react'

export interface MarqueeRect {
  left: number
  top: number
  width: number
  height: number
}

interface UseMarqueeSelectionOptions {
  selectedPaths: Set<string>
  setSelectedPaths: Dispatch<SetStateAction<Set<string>>>
}

/** 网格空白处框选多选：拖动过程实时高亮命中项，抬笔后合并进选中集合 */
export function useMarqueeSelection({ selectedPaths, setSelectedPaths }: UseMarqueeSelectionOptions) {
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null)
  /** 框选过程中命中的文件，实时高亮 */
  const [marqueePaths, setMarqueePaths] = useState<Set<string>>(new Set())
  const gridRef = useRef<HTMLDivElement>(null)
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null)
  const marqueeRectRef = useRef({ left: 0, top: 0, width: 0, height: 0 })
  const marqueeAdditiveRef = useRef(false)
  /** 框选结束后的第一次点击不清空选中 */
  const suppressGridClickRef = useRef(false)

  const startMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.target !== event.currentTarget) return
    const grid = gridRef.current
    if (!grid) return
    const rect = grid.getBoundingClientRect()
    marqueeStartRef.current = {
      x: event.clientX - rect.left + grid.scrollLeft,
      y: event.clientY - rect.top + grid.scrollTop,
    }
    marqueeRectRef.current = {
      left: marqueeStartRef.current.x,
      top: marqueeStartRef.current.y,
      width: 0,
      height: 0,
    }
    marqueeAdditiveRef.current = event.ctrlKey || event.metaKey
    setMarqueePaths(new Set())
    setMarquee({ ...marqueeRectRef.current })
    grid.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  const moveMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = marqueeStartRef.current
    const grid = gridRef.current
    if (!start || !grid) return
    const rect = grid.getBoundingClientRect()
    const x = event.clientX - rect.left + grid.scrollLeft
    const y = event.clientY - rect.top + grid.scrollTop
    const next = {
      left: Math.min(start.x, x),
      top: Math.min(start.y, y),
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y),
    }
    marqueeRectRef.current = next
    setMarquee(next)

    // 框选过程中实时高亮命中的文件
    const left = rect.left + next.left - grid.scrollLeft
    const top = rect.top + next.top - grid.scrollTop
    const right = left + next.width
    const bottom = top + next.height
    const picked = new Set<string>()
    grid.querySelectorAll<HTMLElement>('[data-explorer-path]').forEach((el) => {
      const box = el.getBoundingClientRect()
      if (box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom) {
        const path = el.dataset.explorerPath
        if (path) picked.add(path)
      }
    })
    setMarqueePaths(picked)
  }

  const endMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    const grid = gridRef.current
    if (!grid || !marqueeStartRef.current) return
    const area = marqueeRectRef.current
    const moved = area.width > 3 || area.height > 3
    if (moved) {
      const rect = grid.getBoundingClientRect()
      const left = rect.left + area.left - grid.scrollLeft
      const top = rect.top + area.top - grid.scrollTop
      const right = left + area.width
      const bottom = top + area.height
      const next = new Set<string>(marqueeAdditiveRef.current ? selectedPaths : [])
      grid.querySelectorAll<HTMLElement>('[data-explorer-path]').forEach((el) => {
        const box = el.getBoundingClientRect()
        if (box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom) {
          const path = el.dataset.explorerPath
          if (path) next.add(path)
        }
      })
      setSelectedPaths(next)
      suppressGridClickRef.current = true
    }
    marqueeStartRef.current = null
    setMarquee(null)
    setMarqueePaths(new Set())
    if (grid.hasPointerCapture(event.pointerId)) {
      grid.releasePointerCapture(event.pointerId)
    }
  }

  /** 切换目录时清除框选状态 */
  const clearMarquee = () => {
    setMarquee(null)
    setMarqueePaths(new Set())
  }

  /** 框选手势是否进行中 */
  const isMarqueeActive = () => marqueeStartRef.current !== null

  return {
    gridRef,
    marquee,
    marqueePaths,
    startMarquee,
    moveMarquee,
    endMarquee,
    clearMarquee,
    isMarqueeActive,
    suppressGridClickRef,
  }
}
