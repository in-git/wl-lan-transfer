import { useEffect, useState, type ReactNode } from 'react'
import { getCurrentWindow, type Window } from '@tauri-apps/api/window'

function safeWindow(): Window | null {
  try {
    return getCurrentWindow()
  } catch {
    return null
  }
}

// 多个窗口视图/重挂载共用同一次置顶状态读取，避免重复 IPC
let pinnedRequest: Promise<boolean> | null = null
function readPinned(): Promise<boolean> {
  if (!pinnedRequest) {
    const win = safeWindow()
    pinnedRequest = win ? win.isAlwaysOnTop().catch(() => false) : Promise.resolve(false)
  }
  return pinnedRequest
}
import { Minus, Pin, PinOff, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { useT } from '../../i18n'

export default function TitleBar({ extraActions }: { extraActions?: ReactNode }) {
  const t = useT()
  const [pinned, setPinned] = useState(false)

  useEffect(() => {
    let alive = true
    readPinned()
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
      pinnedRequest = Promise.resolve(next)
      setPinned(next)
    } catch {
      // 权限不可用时保持原状态
    }
  }

  const close = () => {
    // 关闭窗口时收到系统托盘，而不是退出程序；通过托盘菜单“退出程序”可真正退出
    const win = safeWindow()
    if (!win) return
    void win.close().catch(() => {})
  }

  return (
    <header className="app-titlebar" data-tauri-drag-region>
      <div className="titlebar-drag" data-tauri-drag-region>
        <span className="titlebar-mark" />
        <span className="titlebar-title">{t('app.name')}</span>
      </div>
      <div className="titlebar-actions">
        {extraActions}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className="titlebar-btn"
              aria-label={t('titlebar.minimizeWindow')}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={() => {
                safeWindow()?.minimize().catch(() => {})
              }}
            >
              <Minus size={15} />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('titlebar.minimize')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className={`titlebar-btn${pinned ? ' pinned' : ''}`}
              aria-label={pinned ? t('titlebar.unpinWindow') : t('titlebar.pinWindow')}
              aria-pressed={pinned}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={() => void togglePin()}
            >
              {pinned ? <PinOff size={15} /> : <Pin size={15} />}
            </button>
          </TooltipTrigger>
          <TooltipContent>{pinned ? t('titlebar.unpin') : t('titlebar.pin')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className="titlebar-btn close"
              aria-label={t('titlebar.closeToTray')}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={close}
              >
              <X size={15} />
              </button>
              </TooltipTrigger>
              <TooltipContent>{t('titlebar.closeToTray')}</TooltipContent>
        </Tooltip>
      </div>
    </header>
  )
}
