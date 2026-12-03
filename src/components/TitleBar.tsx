import { useEffect, useState } from 'react'
import { getCurrentWindow, type Window } from '@tauri-apps/api/window'
import { api } from '../lib/api'

function safeWindow(): Window | null {
  try {
    return getCurrentWindow()
  } catch {
    return null
  }
}
import { Minus, Pin, PinOff, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

export default function TitleBar() {
  const [pinned, setPinned] = useState(false)

  useEffect(() => {
    let alive = true
    const win = safeWindow()
    win
      ?.isAlwaysOnTop()
      .then((value) => {
        if (alive) setPinned(value)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const togglePin = async () => {
    const win = safeWindow()
    if (!win) return
    const next = !pinned
    try {
      await win.setAlwaysOnTop(next)
      setPinned(next)
    } catch {
      // 权限不可用时保持原状态
    }
  }

  const close = () => {
    try {
      void Promise.resolve(api.exitApp()).catch(() => {})
    } catch {
      // 非 Tauri 环境下忽略
    }
  }

  return (
    <header className="app-titlebar" data-tauri-drag-region>
      <div className="titlebar-drag" data-tauri-drag-region>
        <span className="titlebar-mark" />
        <span className="titlebar-title">文龙局域网传输</span>
      </div>
      <div className="titlebar-actions">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className="titlebar-btn"
              aria-label="最小化窗口"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={() => {
                safeWindow()?.minimize().catch(() => {})
              }}
            >
              <Minus size={15} />
            </button>
          </TooltipTrigger>
          <TooltipContent>最小化</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className={`titlebar-btn${pinned ? ' pinned' : ''}`}
              aria-label={pinned ? '取消置顶' : '置顶窗口'}
              aria-pressed={pinned}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={() => void togglePin()}
            >
              {pinned ? <PinOff size={15} /> : <Pin size={15} />}
            </button>
          </TooltipTrigger>
          <TooltipContent>{pinned ? '取消置顶' : '置顶'}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className="titlebar-btn close"
              aria-label="关闭程序"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={close}
              >
              <X size={15} />
              </button>
              </TooltipTrigger>
              <TooltipContent>关闭程序</TooltipContent>
        </Tooltip>
      </div>
    </header>
  )
}
