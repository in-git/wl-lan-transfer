import { useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

export interface GridResizeHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void
}

export function useGridResize(isOut: boolean) {
/** 宫格默认宽度，作为拖拽最小宽度 */
const GRID_MIN_WIDTH = 384
/** 宫格拖拽最大宽度占消息行宽度的比例 */
const GRID_MAX_RATIO = 0.7
  const [gridWidth, setGridWidth] = useState<number | null>(null)
  const [resizing, setResizing] = useState(false)
  const resizeState = useRef<{
    startX: number
    startWidth: number
    grow: number
    minWidth: number
    maxWidth: number
  } | null>(null)

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const host = event.currentTarget.parentElement
    if (!host) return
    event.preventDefault()
    event.stopPropagation()
    const row = host.closest('.msg-row')
    const rowWidth = row ? row.clientWidth : 0
    const startWidth = host.getBoundingClientRect().width
    const minWidth = Math.min(startWidth, GRID_MIN_WIDTH)
    resizeState.current = {
      startX: event.clientX,
      startWidth,
      grow: isOut ? -1 : 1,
      minWidth,
      maxWidth: Math.max(minWidth, Math.round(rowWidth * GRID_MAX_RATIO)),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setResizing(true)
  }

  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = resizeState.current
    if (!state) return
    const delta = (event.clientX - state.startX) * state.grow
    const width = Math.round(state.startWidth + delta)
    setGridWidth(Math.min(Math.max(width, state.minWidth), state.maxWidth))
  }

  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeState.current) return
    resizeState.current = null
    setResizing(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return {
    gridWidth,
    resizing,
    resizeHandlers: {
      onPointerDown: startResize,
      onPointerMove: moveResize,
      onPointerUp: endResize,
      onPointerCancel: endResize,
    },
  }
}
