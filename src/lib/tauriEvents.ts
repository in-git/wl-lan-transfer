import { listen } from '@tauri-apps/api/event'
import type { UnlistenFn } from '@tauri-apps/api/event'

type SharedHandler = (event: { payload: unknown }) => void

interface Entry {
  handlers: Set<SharedHandler>
  unlisten: UnlistenFn | null
  /** 底层 listen 正在注册中，避免并发订阅重复发 IPC */
  pending: boolean
}

const registry = new Map<string, Entry>()

/**
 * 事件订阅去重：同一事件只向 Tauri 注册一次底层 listener，多个订阅者共享。
 * 组件重渲染/StrictMode/热更新下反复订阅不会重复触发 IPC；
 * 底层监听在窗口生命周期内常驻，避免离开页面再进入时重复 listen/unlisten。
 */
export function listenShared<T>(
  event: string,
  handler: (event: { payload: T }) => void,
): Promise<() => void> {
  const shared = handler as unknown as SharedHandler
  let entry = registry.get(event)
  if (!entry) {
    entry = { handlers: new Set(), unlisten: null, pending: false }
    registry.set(event, entry)
  }
  entry.handlers.add(shared)

  if (!entry.unlisten && !entry.pending) {
    entry.pending = true
    const target = entry
    void listen<T>(event, (payload) => {
      target.handlers.forEach((fn) => fn(payload as unknown as { payload: unknown }))
    })
      .then((stop) => {
        target.pending = false
        target.unlisten = stop
      })
      .catch(() => {
        target.pending = false
        // 注册失败（如非 Tauri 环境）时移除空 entry，允许后续重试
        if (target.handlers.size === 0 && registry.get(event) === target) {
          registry.delete(event)
        }
      })
  }

  return Promise.resolve(() => {
    registry.get(event)?.handlers.delete(shared)
  })
}

// 开发期热更新会重建本模块，旧 registry 随之丢失但底层监听仍在；
// 不清理会让同一事件在每次热更新后重复注册一次 IPC。
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    for (const entry of registry.values()) {
      entry.unlisten?.()
    }
    registry.clear()
  })
}
