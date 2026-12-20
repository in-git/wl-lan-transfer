export interface DeleteConfirmResult {
  confirmed: boolean
  /** 是否同时删除磁盘上的接收文件 */
  deleteFile: boolean
}

export interface DeleteConfirmOptions {
  /** 是否展示「同时删除文件」勾选项 */
  showDeleteFile?: boolean
}

export interface PendingDeleteConfirm {
  title: string
  showDeleteFile: boolean
}

type Resolve = (result: DeleteConfirmResult) => void

// 模块级单例：删除确认不依赖 React Context，useLanLink 在 App 函数体内调用，
// 无法消费 JSX Provider 的 context，因此用订阅式 promise 服务统一承载。
let pendingResolve: Resolve | null = null
let pendingTitle = ''
let pendingShowDeleteFile = false
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

/** 当前待处理的删除确认；没有时为 null */
export function getPendingDeleteConfirm(): PendingDeleteConfirm | null {
  if (pendingResolve === null) return null
  return { title: pendingTitle, showDeleteFile: pendingShowDeleteFile }
}

export function subscribeDeleteConfirm(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 请求一次删除确认；取消/关闭时 confirmed 为 false */
export function requestDeleteConfirm(
  title: string,
  options: DeleteConfirmOptions = {},
): Promise<DeleteConfirmResult> {
  // 上一个请求尚未处理时先取消它，保证任意时刻只有一个确认弹窗
  pendingResolve?.({ confirmed: false, deleteFile: false })
  pendingTitle = title
  pendingShowDeleteFile = Boolean(options.showDeleteFile)
  return new Promise<DeleteConfirmResult>((resolve) => {
    pendingResolve = resolve
    // 先登记再通知，确保订阅者读到的是当前请求
    notify()
  })
}

/** 结束当前确认请求并通知弹窗关闭 */
export function settleDeleteConfirm(confirmed: boolean, deleteFile = false) {
  const resolve = pendingResolve
  pendingResolve = null
  pendingTitle = ''
  pendingShowDeleteFile = false
  notify()
  resolve?.(
    confirmed ? { confirmed: true, deleteFile } : { confirmed: false, deleteFile: false },
  )
}
