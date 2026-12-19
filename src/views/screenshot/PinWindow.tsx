import { useEffect, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { api } from '../../lib/api'
import { useT } from '../../i18n'

/** 桌面贴图窗口：无边框置顶展示截图，整窗可拖动，Esc 或右上角按钮关闭 */
export default function PinWindow() {
  const t = useT()
  const [path, setPath] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let value = ''
    try {
      value = new URLSearchParams(window.location.search).get('pin') ?? ''
    } catch {
      value = ''
    }
    if (!value) setFailed(true)
    else setPath(value)
  }, [])

  useEffect(() => {
    if (!path) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void getCurrentWindow().destroy()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [path])

  const close = () => void getCurrentWindow().destroy()

  if (failed) {
    return (
      <div className="pin-window pin-failed">
        <span>{t('ui.pinLoadFailed')}</span>
        <button type="button" className="pin-retry-close" onClick={close}>
          {t('common.close')}
        </button>
      </div>
    )
  }

  return (
    <div className="pin-window" data-tauri-drag-region>
      {path && (
        <img
          className="pin-image"
          src={convertFileSrc(path)}
          alt=""
          draggable={false}
          data-tauri-drag-region
          onLoad={() => {
            // 先关闭系统窗口过渡动画再显示，避免贴图出现时带缩放/淡入动效
            void api
              .disableWindowTransitions()
              .catch(() => {})
              .finally(() => void getCurrentWindow().show())
          }}
        />
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="pin-close"
            aria-label={t('ui.closePin')}
            onClick={close}
          >
            ×
          </button>
        </TooltipTrigger>
        <TooltipContent>{t('ui.closePin')}</TooltipContent>
      </Tooltip>
    </div>
  )
}
