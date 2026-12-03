import { useEffect } from 'react'
import { PhysicalSize } from '@tauri-apps/api/dpi'
import { getCurrentWindow } from '@tauri-apps/api/window'

const SIZE_KEY = 'lanlink.windowSize'
const MIN_W = 720
const MIN_H = 520
const MAX_W = 2560
const MAX_H = 1600

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value)))
}

export function useWindowSize() {
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    let timer: number | null = null

    const boot = async () => {
      let win
      try {
        win = getCurrentWindow()
      } catch {
        return
      }
      try {
        const raw = localStorage.getItem(SIZE_KEY)
        if (raw) {
          const saved = JSON.parse(raw) as { width: number; height: number }
          if (
            Number.isFinite(saved.width) &&
            Number.isFinite(saved.height) &&
            saved.width >= MIN_W &&
            saved.height >= MIN_H
          ) {
            await win.setSize(
              new PhysicalSize(
                clamp(saved.width, MIN_W, MAX_W),
                clamp(saved.height, MIN_H, MAX_H),
              ),
            )
          }
        }
      } catch {
        // 忽略无效的历史尺寸
      }

      unlisten = await win.onResized(({ payload }) => {
        if (disposed) return
        if (timer) window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          if (disposed || payload.width < MIN_W || payload.height < MIN_H) return
          localStorage.setItem(
            SIZE_KEY,
            JSON.stringify({
              width: clamp(payload.width, MIN_W, MAX_W),
              height: clamp(payload.height, MIN_H, MAX_H),
            }),
          )
        }, 240)
      })
    }

    void boot()

    return () => {
      disposed = true
      if (timer) window.clearTimeout(timer)
      unlisten?.()
    }
  }, [])
}
