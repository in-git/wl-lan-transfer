import { useCallback, useRef, useState, type MutableRefObject } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { save } from '@tauri-apps/plugin-dialog'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { isExecutableFile } from '../../lib/format'

interface FileActionsDeps {
  showToast: (text: string) => void
  handleRemoved: (id: string) => void
  /** 立即从界面移除整批卡片，返回撤销函数：先处理 UI，再等待后端结果 */
  dismissBatch: (batchId: string, peerId: string) => () => void
  /** 应用内原生拖拽标记，避免落下时误发送 */
  selfDragRef: MutableRefObject<boolean>
}

/** 本地文件打开/另存/复制、接收与发送控制等文件操作 */
export function useFileActions({ showToast, handleRemoved, dismissBatch, selfDragRef }: FileActionsDeps) {
  /** 打开可执行文件前的安全确认 */
  const [executableOpen, setExecutableOpen] = useState<{ path: string; name: string } | null>(null)
  const executableRef = useRef<{ path: string; name: string } | null>(null)

  const openFile = useCallback(
    (path: string) => {
      void api.fileExists(path)
        .then((exists) => {
          if (!exists) {
            showToast(t('status.fileInvalid'))
            return
          }
          const name = path.split(/[\\/]/).pop() || path
          if (isExecutableFile(name)) {
            executableRef.current = { path, name }
            setExecutableOpen({ path, name })
            return
          }
          return api.openPath(path).catch(() => showToast(t('status.fileInvalid')))
        })
        .catch(() => showToast(t('status.fileInvalid')))
    },
    [setExecutableOpen, showToast],
  )

  /** 用户确认是否运行可执行文件 */
  const resolveExecutableOpen = useCallback(
    (approved: boolean) => {
      const current = executableRef.current
      executableRef.current = null
      setExecutableOpen(null)
      if (current && approved) {
        void api.openPath(current.path).catch(() => showToast(t('status.fileInvalid')))
      }
    },
    [setExecutableOpen, showToast],
  )

  const revealFile = useCallback(
    (path: string) => {
      void api.fileExists(path)
        .then((exists) => {
          if (!exists) {
            showToast(t('status.fileInvalid'))
            return
          }
          return api.revealInFolder(path).catch(() => showToast(t('status.fileInvalid')))
        })
        .catch(() => showToast(t('status.fileInvalid')))
    },
    [showToast],
  )

  /** 打开文件夹（path 传目录时直接打开该目录） */
  const openFolder = useCallback(
    (path: string) => {
      void api.openPath(path).catch(() => showToast(t('status.fileInvalid')))
    },
    [showToast],
  )

  const downloadFile = useCallback(
    async (path: string) => {
      try {
        if (!(await api.fileExists(path))) {
          showToast(t('status.fileInvalid'))
          return
        }
        const saved = await api.downloadFile(path)
        showToast(t('status.savedToReceiveDir', { name: saved.split(/[\\/]/).pop() ?? '' }))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const saveAs = useCallback(
    async (path: string, fileName?: string) => {
      try {
        if (!(await api.fileExists(path))) {
          showToast(t('status.fileInvalid'))
          return
        }
        const name = fileName?.split(/[\\/]/).pop() || 'image.png'
        const ext = name.includes('.') ? name.split('.').pop() : ''
        const target = await save({
          title: t('status.saveAsTitle'),
          defaultPath: name,
          filters: ext ? [{ name: t('status.imageFileFilter'), extensions: [ext] }] : [],
        })
        if (!target) return
        await api.saveFileAs(path, target)
        showToast(t('status.savedToPath'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const startNativeDrag = useCallback(
    (paths: string[] | string, shiftKey: boolean, onEnd?: () => void) => {
      if (shiftKey) return
      selfDragRef.current = true
      api
        .startNativeDrag(paths, () => {
          selfDragRef.current = false
          onEnd?.()
        })
        .catch((err) => {
          selfDragRef.current = false
          showToast(t('status.nativeDragFailed', { error: String(err) }))
        })
    },
    [selfDragRef, showToast],
  )

  const copyImage = useCallback(
    async (path: string) => {
      try {
        const response = await fetch(convertFileSrc(path))
        const blob = await response.blob()
        const bitmap = await createImageBitmap(blob)
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const context = canvas.getContext('2d')
        if (!context) throw new Error(t('status.canvasUnavailable'))
        context.drawImage(bitmap, 0, 0)
        bitmap.close()
        const pngBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((result) => {
            if (result) resolve(result)
            else reject(new Error(t('status.imageConvertFailed')))
          }, 'image/png')
        })
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
        showToast(t('status.imageCopied'))
      } catch (err) {
        showToast(t('status.copyImageFailed', { error: String(err) }))
      }
    },
    [showToast],
  )

  const cancelReceive = useCallback(
    async (id: string, peerId: string) => {
      try {
        await api.cancelReceive(id, peerId)
        handleRemoved(id)
        handleRemoved(`${id}-notice`)
        showToast(t('status.receiveCanceled'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [handleRemoved, showToast],
  )

  const setSendPaused = useCallback(
    async (id: string, paused: boolean) => {
      try {
        await api.setSendPaused(id, paused)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const setReceivePaused = useCallback(
    async (id: string, paused: boolean) => {
      try {
        await api.setReceivePaused(id, paused)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  /** 整批暂停 / 继续接收：本地与对方一起暂停，避免剩余排队文件继续开传 */
  const setReceiveBatchPaused = useCallback(
    async (batchId: string, peerId: string, paused: boolean) => {
      try {
        await api.setReceiveBatchPaused(batchId, peerId, paused)
      } catch (err) {
        showToast(String(err))
        throw err
      }
    },
    [showToast],
  )

  /** 取消整批接收：删除该批次的接收卡片，并让对方停止剩余文件 */
  const cancelReceiveBatch = useCallback(
    async (batchId: string, peerId: string) => {
      try {
        await api.cancelReceiveBatch(batchId, peerId)
        showToast(t('chat.batchReceiveCancelled'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  /** 发送方整批暂停 / 继续：只影响仍在传输或排队的文件 */
  const setSendBatchPaused = useCallback(
    async (batchId: string, paused: boolean) => {
      try {
        await api.setSendBatchPaused(batchId, paused)
      } catch (err) {
        showToast(String(err))
        throw err
      }
    },
    [showToast],
  )

  /** 发送方取消整批发送：等后端确认取消成功后才移除卡片，失败则保留现场 */
  const cancelSendBatch = useCallback(
    async (batchId: string, peerId: string) => {
      try {
        await api.cancelSendBatch(batchId, peerId)
        dismissBatch(batchId, peerId)
      } catch (err) {
        showToast(String(err))
      }
    },
    [dismissBatch, showToast],
  )

  /** 重试整批失败的文件：发送方续传，接收方请求对方重发 */
  const retryBatch = useCallback(
    async (batchId: string, peerId: string, direction: 'in' | 'out') => {
      try {
        if (direction === 'out') await api.retrySendBatch(batchId)
        else await api.retryReceiveBatch(batchId, peerId)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  /** 重试批次内单个失败文件 */
  const retryBatchFile = useCallback(
    async (batchId: string, id: string) => {
      try {
        await api.retrySendBatchFile(batchId, id)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const openUrl = useCallback((url: string) => {
    api.openUrl(url).catch(() => window.open(url, '_blank', 'noopener,noreferrer'))
  }, [])

  return {
    executableOpen,
    resolveExecutableOpen,
    openFile,
    revealFile,
    openFolder,
    downloadFile,
    saveAs,
    startNativeDrag,
    copyImage,
    cancelReceive,
    setSendPaused,
    setReceivePaused,
    setReceiveBatchPaused,
    cancelReceiveBatch,
    setSendBatchPaused,
    cancelSendBatch,
    retryBatch,
    retryBatchFile,
    openUrl,
  }
}
