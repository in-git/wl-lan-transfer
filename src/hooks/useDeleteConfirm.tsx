import { useEffect, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog'
import { t } from '../i18n'

export interface DeleteConfirmResult {
  confirmed: boolean
  /** 是否同时删除磁盘上的接收文件 */
  deleteFile: boolean
}

interface DeleteConfirmOptions {
  /** 是否展示「同时删除文件」勾选项 */
  showDeleteFile?: boolean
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

function settle(confirmed: boolean, deleteFile = false) {
  const resolve = pendingResolve
  pendingResolve = null
  pendingTitle = ''
  pendingShowDeleteFile = false
  notify()
  resolve?.(
    confirmed ? { confirmed: true, deleteFile } : { confirmed: false, deleteFile: false },
  )
}

export function DeleteConfirmDialog() {
  const [open, setOpen] = useState(pendingResolve !== null)
  const [title, setTitle] = useState(pendingTitle)
  const [showDeleteFile, setShowDeleteFile] = useState(pendingShowDeleteFile)
  const [deleteFile, setDeleteFile] = useState(false)

  useEffect(() => {
    const listener = () => {
      const active = pendingResolve !== null
      setOpen(active)
      if (active) {
        setTitle(pendingTitle)
        setShowDeleteFile(pendingShowDeleteFile)
        setDeleteFile(false)
      }
    }
    listeners.add(listener)
    listener()
    return () => {
      listeners.delete(listener)
    }
  }, [])

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) settle(false)
      }}
    >
      <AlertDialogContent aria-describedby={undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
        </AlertDialogHeader>
        {showDeleteFile && (
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-destructive"
              checked={deleteFile}
              onChange={(event) => setDeleteFile(event.target.checked)}
            />
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-[11px] leading-normal text-muted-foreground">
                {t('ui.confirmDeleteFile')}
              </span>
            </span>
          </label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => settle(false)}>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className="modal-danger-btn"
            onClick={() => settle(true, showDeleteFile && deleteFile)}
          >
            {t('common.delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
