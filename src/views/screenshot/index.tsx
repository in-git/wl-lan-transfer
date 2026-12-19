import { useEffect, useRef, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { WebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { Event } from '@tauri-apps/api/event'
import { listenShared as listen } from '../../lib/tauriEvents'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Check, Pin, Star, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { api } from '../../lib/api'
import { playShutterSound } from '../../lib/sound'
import { useT } from '../../i18n'

interface CaptureInfo {
  path: string
  width: number
  height: number
}

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

interface ColorSample {
  x: number
  y: number
  hex: string
}

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

interface DragState {
  mode: 'new' | 'move' | 'resize'
  handle?: Handle
  startX: number
  startY: number
  base: Rect
  hover: Rect | null
}

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max))

const rectFromPoints = (x1: number, y1: number, x2: number, y2: number): Rect => ({
  left: Math.min(x1, x2),
  top: Math.min(y1, y2),
  width: Math.abs(x2 - x1),
  height: Math.abs(y2 - y1),
})

const resizeRect = (base: Rect, handle: Handle, dx: number, dy: number): Rect => {
  const maxX = window.innerWidth
  const maxY = window.innerHeight
  let left = base.left
  let top = base.top
  let right = base.left + base.width
  let bottom = base.top + base.height
  if (handle.includes('w')) left = clamp(base.left + dx, 0, maxX)
  if (handle.includes('e')) right = clamp(right + dx, 0, maxX)
  if (handle.includes('n')) top = clamp(base.top + dy, 0, maxY)
  if (handle.includes('s')) bottom = clamp(bottom + dy, 0, maxY)
  return {
    left: Math.min(left, right),
    top: Math.min(top, bottom),
    width: Math.abs(right - left),
    height: Math.abs(bottom - top),
  }
}

export default function ScreenshotOverlay() {
  const t = useT()
  const [info, setInfo] = useState<CaptureInfo | null>(null)
  const [rect, setRect] = useState<Rect | null>(null)
  const [hover, setHover] = useState<Rect | null>(null)
  const [error, setError] = useState('')
  const [favorited, setFavorited] = useState(false)
  const [favoriteBusy, setFavoriteBusy] = useState(false)
  const [color, setColor] = useState<ColorSample | null>(null)
  const [showColor, setShowColor] = useState(false)
  const [copied, setCopied] = useState(false)
  const infoRef = useRef<CaptureInfo | null>(null)
  const backdropRef = useRef<HTMLImageElement | null>(null)
  const rectRef = useRef<Rect | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const busyRef = useRef(false)
  const confirmRef = useRef<() => void>(() => {})
  const colorRef = useRef<ColorSample | null>(null)
  const copyColorRef = useRef<() => void>(() => {})
  const copiedTimerRef = useRef<number | null>(null)
  infoRef.current = info
  rectRef.current = rect
  colorRef.current = color

  useEffect(() => {
    let cancelled = false
    let attempts = 0
    const load = async () => {
      try {
        const value = await api.screenshotCapture()
        if (cancelled) return
        if (value) {
          setInfo(value)
          return
        }
        if (attempts++ < 30) window.setTimeout(() => void load(), 100)
      } catch (err) {
        if (!cancelled) setError(String(err))
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  // 复用常驻浮层：每次截图由后端推送新的画面并重置状态
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    void listen<CaptureInfo>('screenshot-refresh', (event) => {
      busyRef.current = false
      dragRef.current = null
      setRect(null)
      setHover(null)
      setFavorited(false)
      setFavoriteBusy(false)
      setColor(null)
      setShowColor(false)
      setCopied(false)
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = null
      }
      setError('')
      if (event.payload) setInfo(event.payload)
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  // 冻结帧解码完成后再显示浮层：保证 WebView 首帧就是截图内容，消除初次截图闪黑
  useEffect(() => {
    if (!info) return
    let cancelled = false
    const reveal = async () => {
      const image = backdropRef.current
      if (image) {
        try {
          await image.decode()
        } catch {
          // 解码失败也要显示，避免浮层卡在隐藏状态
        }
      }
      if (cancelled) return
      // 等一帧让位图提交到合成器；隐藏窗口的 rAF 可能暂停，加超时兜底
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 50)
        requestAnimationFrame(() => {
          window.clearTimeout(timer)
          resolve()
        })
      })
      if (cancelled) return
      try {
        await getCurrentWindow().show()
        await getCurrentWindow().setFocus()
      } catch {
        // 权限不足或窗口已关闭时忽略，后端看门狗会兜底显示
      }
    }
    void reveal()
    return () => {
      cancelled = true
    }
  }, [info])

  // 鼠标移动时高亮光标下的应用窗口
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    void listen<{ x: number; y: number; width: number; height: number } | null>(
      'screenshot-hover',
      (event) => {
        if (rectRef.current || dragRef.current) return
        const payload = event.payload
        const capture = infoRef.current
        if (!payload || !capture) {
          setHover(null)
          return
        }
        const scaleX = capture.width / window.innerWidth
        const scaleY = capture.height / window.innerHeight
        setHover({
          left: payload.x / scaleX,
          top: payload.y / scaleY,
          width: payload.width / scaleX,
          height: payload.height / scaleY,
        })
      },
    )
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  // 实时接收光标下的颜色
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    void listen<{ x: number; y: number; hex: string } | null>('screenshot-color', (event) => {
      const payload = event.payload
      const capture = infoRef.current
      if (!payload || !capture) {
        setColor(null)
        return
      }
      const scaleX = capture.width / window.innerWidth
      const scaleY = capture.height / window.innerHeight
      setColor({ hex: payload.hex, x: payload.x / scaleX, y: payload.y / scaleY })
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  // 颜色变化后收起“已复制”反馈
  useEffect(() => {
    setCopied(false)
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = null
    }
  }, [color?.hex])

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = null
      }
    },
    [],
  )

  // 按住 Ctrl 才显示取色文本
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Control') setShowColor(true)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Control') {
        setShowColor(false)
        setCopied(false)
      }
    }
    const onBlur = () => {
      setShowColor(false)
      setCopied(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const scaleX = info ? info.width / window.innerWidth : 1
  const scaleY = info ? info.height / window.innerHeight : 1

  const finish = (area: Rect) => {
    if (!info || busyRef.current) return
    const width = Math.round(area.width * scaleX)
    const height = Math.round(area.height * scaleY)
    if (width < 1 || height < 1) return
    busyRef.current = true
    playShutterSound()
    const overlayWindow = getCurrentWindow()
    void overlayWindow.hide()
    void api
      .finishScreenshot({
        x: Math.max(0, Math.round(area.left * scaleX)),
        y: Math.max(0, Math.round(area.top * scaleY)),
        width,
        height,
      })
      .catch((err) => {
        busyRef.current = false
        setError(String(err))
        void overlayWindow.show()
        void overlayWindow.setFocus()
      })
  }

  const confirm = () => {
    const area = rectRef.current
    if (area) finish(area)
  }
  confirmRef.current = confirm

  const copyColor = () => {
    const sample = colorRef.current
    if (!sample) return
    const write = async () => {
      try {
        await navigator.clipboard.writeText(sample.hex)
      } catch {
        const input = document.createElement('textarea')
        input.value = sample.hex
        input.style.position = 'fixed'
        input.style.opacity = '0'
        document.body.appendChild(input)
        input.focus()
        input.select()
        document.execCommand('copy')
        input.remove()
      }
    }
    void write()
      .then(() => {
        setCopied(true)
        if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = window.setTimeout(() => {
          copiedTimerRef.current = null
          setCopied(false)
        }, 1200)
      })
      .catch((err) => setError(String(err)))
  }
  copyColorRef.current = copyColor

  const favorite = () => {
    const area = rectRef.current
    if (!area || favoriteBusy || favorited) return
    setFavoriteBusy(true)
    void api
      .favoriteScreenshot(
        {
          x: Math.max(0, Math.round(area.left * scaleX)),
          y: Math.max(0, Math.round(area.top * scaleY)),
          width: Math.max(1, Math.round(area.width * scaleX)),
          height: Math.max(1, Math.round(area.height * scaleY)),
        },
        `${t('screenshot.favoriteTitle')} ${new Date().toLocaleString()}`,
      )
      .then(() => setFavorited(true))
      .catch((err) => setError(String(err)))
      .finally(() => setFavoriteBusy(false))
  }

  /** 钉在桌面：裁剪存图后由前端创建置顶贴图窗口（Rust 侧建窗口在 Windows 上会死锁），钉完退出框选会话 */
  const pin = () => {
    const area = rectRef.current
    if (!area || busyRef.current) return
    busyRef.current = true
    void api
      .pinScreenshot({
        x: Math.max(0, Math.round(area.left * scaleX)),
        y: Math.max(0, Math.round(area.top * scaleY)),
        width: Math.max(1, Math.round(area.width * scaleX)),
        height: Math.max(1, Math.round(area.height * scaleY)),
      })
      .then((result) => {
        // 物理像素 → 逻辑像素（覆盖层与虚拟屏原点在同一缩放上下文）
        const dpr = window.devicePixelRatio || 1
        // 贴图窗口含 1px 描边 + 2px 内边距，外扩补偿保证图像与原区域像素对齐
        const frame = 3
        const label = `pin-${Date.now()}-${Math.round(Math.random() * 1e6)}`
        const pinWindow = new WebviewWindow(label, {
          url: `index.html?pin=${encodeURIComponent(result.path)}`,
          x: result.x / dpr - frame,
          y: result.y / dpr - frame,
          width: result.width / dpr + frame * 2,
          height: result.height / dpr + frame * 2,
          title: t('ui.pinTitle'),
          decorations: false,
          alwaysOnTop: true,
          skipTaskbar: true,
          resizable: false,
          shadow: false,
          visible: false,
        })
        void pinWindow.once('tauri://error', (event: Event<unknown>) => {
          busyRef.current = false
          setError(String(event.payload))
          const overlayWindow = getCurrentWindow()
          void overlayWindow.show()
          void overlayWindow.setFocus()
        })
      })
      .catch((err) => {
        busyRef.current = false
        setError(String(err))
        const overlayWindow = getCurrentWindow()
        void overlayWindow.show()
        void overlayWindow.setFocus()
      })
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        void api.cancelScreenshot()
        return
      }
      if (event.key === 'F3') {
        // 框选状态下重新截图
        void api.startScreenshot().catch(() => {})
        return
      }
      if (event.key.toLowerCase() === 'c' && !event.altKey && !event.metaKey) {
        event.preventDefault()
        if (!event.repeat) copyColorRef.current()
        return
      }
      if (event.key === 'Enter') confirmRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const pointInRect = (x: number, y: number, area: Rect) =>
    x >= area.left &&
    x <= area.left + area.width &&
    y >= area.top &&
    y <= area.top + area.height

  const toolbarStyle = (() => {
    if (!rect) return undefined
    const top = rect.top + rect.height + 8 + 36 <= window.innerHeight
      ? rect.top + rect.height + 8
      : Math.max(8, rect.top - 44)
    const left = clamp(rect.left + rect.width - 166, 8, window.innerWidth - 174)
    return { left, top }
  })()

  const colorTipStyle = (() => {
    if (!color) return null
    const left = clamp(color.x, 84, window.innerWidth - 84)
    const below = color.y + 64 <= window.innerHeight
    return {
      left,
      top: below ? color.y + 18 : color.y - 12,
      transform: below ? 'translateX(-50%)' : 'translate(-50%, -100%)',
    }
  })()

  return (
    <div
      className="screenshot-overlay"
      onPointerDown={(event) => {
        if (event.button !== 0 || busyRef.current) return
        const point = { x: event.clientX, y: event.clientY }
        event.currentTarget.setPointerCapture(event.pointerId)
        event.preventDefault()
        const handleEl = (event.target as HTMLElement).closest<HTMLElement>('[data-handle]')
        if (handleEl && rect) {
          dragRef.current = {
            mode: 'resize',
            handle: handleEl.dataset.handle as Handle,
            startX: point.x,
            startY: point.y,
            base: rect,
            hover: null,
          }
          return
        }
        if (rect && pointInRect(point.x, point.y, rect)) {
          dragRef.current = { mode: 'move', startX: point.x, startY: point.y, base: rect, hover: null }
          return
        }
        dragRef.current = {
          mode: 'new',
          startX: point.x,
          startY: point.y,
          base: { left: point.x, top: point.y, width: 0, height: 0 },
          hover,
        }
        setRect({ left: point.x, top: point.y, width: 0, height: 0 })
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current
        if (!drag) return
        const dx = event.clientX - drag.startX
        const dy = event.clientY - drag.startY
        if (drag.mode === 'new') {
          setRect(rectFromPoints(drag.startX, drag.startY, event.clientX, event.clientY))
          return
        }
        if (drag.mode === 'move') {
          setRect({
            left: clamp(drag.base.left + dx, 0, window.innerWidth - drag.base.width),
            top: clamp(drag.base.top + dy, 0, window.innerHeight - drag.base.height),
            width: drag.base.width,
            height: drag.base.height,
          })
          return
        }
        if (drag.handle) setRect(resizeRect(drag.base, drag.handle, dx, dy))
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current
        dragRef.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
        if (!drag) return
        const area = rectRef.current
        if (drag.mode === 'new') {
          if (!area || area.width < 4 || area.height < 4) {
            setHover(null)
            setFavorited(false)
            setRect(
              drag.hover ?? {
                left: 0,
                top: 0,
                width: window.innerWidth,
                height: window.innerHeight,
              },
            )
          }
          return
        }
        if (!area) setRect(null)
      }}
      onPointerCancel={() => {
        dragRef.current = null
        setRect(null)
      }}
      onDoubleClick={(event) => {
        if (rect && pointInRect(event.clientX, event.clientY, rect)) confirm()
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        void api.cancelScreenshot()
      }}
    >
      {info && (
        <img
          key={info.path}
          ref={backdropRef}
          className="screenshot-backdrop"
          src={convertFileSrc(info.path)}
          alt=""
          draggable={false}
        />
      )}
      {rect ? (
        <div
          className="screenshot-selection"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          }}
        >
          {HANDLES.map((handle) => (
            <span key={handle} className={`screenshot-handle handle-${handle}`} data-handle={handle} />
          ))}
          <span className="screenshot-size">
            {Math.round(rect.width * scaleX)} × {Math.round(rect.height * scaleY)}
          </span>
        </div>
      ) : hover ? (
        <div
          className="screenshot-selection is-hover"
          style={{
            left: hover.left,
            top: hover.top,
            width: hover.width,
            height: hover.height,
          }}
        />
      ) : (
        <div className="screenshot-dim" />
      )}
      {showColor && color && colorTipStyle && (
        <div className="screenshot-color" style={colorTipStyle}>
          <span className="screenshot-color-swatch" style={{ background: color.hex }} />
          <span>{color.hex}</span>
          {copied && <span className="screenshot-color-copied">{t('common.copied')}</span>}
        </div>
      )}
      {rect && toolbarStyle && (
        <div
          className="screenshot-actions"
          style={toolbarStyle}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="screenshot-action cancel"
                aria-label={t('common.cancel')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => void api.cancelScreenshot()}
              >
                <X size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('common.cancel')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={`screenshot-action favorite${favorited ? ' is-active' : ''}`}
                aria-label={favorited ? t('screenshot.favorited') : t('screenshot.favorite')}
                disabled={favoriteBusy || favorited}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={favorite}
              >
                <Star size={16} fill={favorited ? 'currentColor' : 'none'} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {favorited ? t('screenshot.favorited') : t('screenshot.favorite')}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="screenshot-action pin"
                aria-label={t('ui.pinToDesktop')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={pin}
              >
                <Pin size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('ui.pinToDesktop')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="screenshot-action confirm"
                aria-label={t('common.done')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={confirm}
              >
                <Check size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('common.done')}</TooltipContent>
          </Tooltip>
        </div>
      )}
      {error && <div className="screenshot-hint screenshot-error">{error}</div>}
    </div>
  )
}
