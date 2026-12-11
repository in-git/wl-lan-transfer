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

/** 窗口初始化（恢复尺寸、显示、注册 resize）只跑一次：StrictMode 双挂载会重复 IPC */
let booted = false

export function useWindowSize() {
  useEffect(() => {
    if (booted) return
    booted = true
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

      // 尺寸恢复完成后再显示窗口，避免先显示默认大小再放大
      try {
        await win.show()
        await win.setFocus()
      } catch {
        // 权限受限时忽略，窗口仍由系统/托盘逻辑控制
      }

      try {
        // 监听随窗口生命周期常驻：StrictMode 的模拟卸载不会注销它，
        // 否则会出现“注册后又注销”的重复 IPC
        await win.onResized(({ payload }) => {
          if (timer) window.clearTimeout(timer)
          timer = window.setTimeout(() => {
            if (payload.width < MIN_W || payload.height < MIN_H) return
            localStorage.setItem(
              SIZE_KEY,
              JSON.stringify({
                width: clamp(payload.width, MIN_W, MAX_W),
                height: clamp(payload.height, MIN_H, MAX_H),
              }),
            )
          }, 240)
        })
      } catch {
        // 注册失败时忽略，尺寸仍可手动调整
      }
    }

    void boot()

    return () => {
      if (timer) window.clearTimeout(timer)
    }
  }, [])
}
