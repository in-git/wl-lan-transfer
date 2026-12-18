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

type Resolve = (confirmed: boolean) => void

// 模块级单例：删除确认不依赖 React Context，useLanLink 在 App 函数体内调用，
// 无法消费 JSX Provider 的 context，因此用订阅式 promise 服务统一承载。
let pendingResolve: Resolve | null = null
let pendingTitle = ''
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

/** 请求一次删除确认；弹窗确认返回 true，取消/关闭返回 false */
export function requestDeleteConfirm(title: string): Promise<boolean> {
  // 上一个请求尚未处理时先取消它，保证任意时刻只有一个确认弹窗
  pendingResolve?.(false)
  pendingTitle = title
  return new Promise<boolean>((resolve) => {
    pendingResolve = resolve
    // 先登记再通知，确保订阅者读到的是当前请求
    notify()
  })
}

function settle(confirmed: boolean) {
  const resolve = pendingResolve
  pendingResolve = null
  pendingTitle = ''
  notify()
  resolve?.(confirmed)
}

export function DeleteConfirmDialog() {
  const [open, setOpen] = useState(pendingResolve !== null)
  const [title, setTitle] = useState(pendingTitle)

  useEffect(() => {
    const listener = () => {
      const active = pendingResolve !== null
      setOpen(active)
      if (active) setTitle(pendingTitle)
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
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => settle(false)}>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className="modal-danger-btn"
            onClick={() => settle(true)}
          >
            {t('common.delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
