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
import { IconLogo } from '../../components/Icons'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { cn } from '../../lib/utils'
import { useT } from '../../i18n'

/** 标题栏图标按钮基础样式；TaskDock 的触发器复用同一组工具类 */
const titlebarBtnClass =
  'inline-flex h-full w-[46px] items-center justify-center text-muted-foreground! transition-colors ease-spring hover:bg-muted! hover:text-foreground!'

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
    <header
      className="relative z-[70] flex h-[38px] w-full flex-[0_0_38px] items-center justify-between border-b border-border bg-glass-strong pl-4 select-none backdrop-blur-[20px] backdrop-saturate-[1.8]"
      data-tauri-drag-region
    >
      <div className="flex h-full min-w-0 flex-1 items-center gap-2" data-tauri-drag-region>
        <IconLogo size={16} className="flex-none" />
        <span className="truncate text-xs font-medium tracking-[-0.005em] text-muted-foreground">
          {t('app.name')}
        </span>
      </div>
      <div className="flex h-full flex-none items-center">
        {extraActions}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className={titlebarBtnClass}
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
              className={cn(titlebarBtnClass, pinned && 'text-primary! hover:text-primary!')}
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
              className={cn(titlebarBtnClass, 'hover:bg-destructive! hover:text-destructive-foreground!')}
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
