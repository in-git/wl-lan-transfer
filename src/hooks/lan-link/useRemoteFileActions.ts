import { useCallback } from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import type { RemoteEntry, RemoteSelectionItem } from '../../types'

interface RemoteFileActionsDeps {
  showToast: (text: string) => void
}

/** 远程文件浏览、下载与拖拽准备操作 */
export function useRemoteFileActions({ showToast }: RemoteFileActionsDeps) {
  /** 双击打开远程文件：size+modified 命中本地缓存直接打开，否则重新下载到 SharedFolder */
  const openRemoteFile = useCallback(
    async (peerId: string, entry: RemoteEntry) => {
      try {
        return await api.openRemoteAccessFile(
          peerId,
          entry.path,
          entry.name,
          true,
          entry.size,
          entry.modified,
        )
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  const listRemoteAccess = useCallback(
    (peerId: string, path: string, enter?: boolean) =>
      api.listRemoteAccess(peerId, path, enter),
    [],
  )

  const remoteAccessPreviewUrl = useCallback(
    (peerId: string, path: string) => api.remoteAccessPreviewUrl(peerId, path),
    [],
  )

  const downloadRemoteFile = useCallback(
    async (peerId: string, path: string, name?: string, open?: boolean) => {
      try {
        const saved = await api.downloadRemoteAccessFile(peerId, path, name, open)
        showToast(t('status.savedToReceiveDir', { name: saved.split(/[\\/]/).pop() ?? '' }))
        return saved
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  const downloadRemoteSelection = useCallback(
    async (peerId: string, items: RemoteSelectionItem[]) => {
      if (items.length === 0) return null
      try {
        const saved = await api.downloadRemoteAccessSelection(peerId, items)
        showToast(t('status.batchDownloadDone', { name: saved.split(/[\\/]/).pop() ?? '' }))
        return saved
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  const prepareRemoteDrag = useCallback(
    async (peerId: string, items: RemoteSelectionItem[]) => {
      if (items.length === 0) return null
      try {
        return await api.prepareRemoteDrag(peerId, items)
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  const startRemoteDownload = useCallback(
    async (peerId: string, path: string, name?: string) => {
      try {
        return await api.startRemoteDownload(peerId, path, name)
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  /** 下载所选：文件夹递归展开，每个文件各入一条下载任务 */
  const startRemoteSelectionDownload = useCallback(
    async (peerId: string, items: RemoteSelectionItem[]) => {
      if (items.length === 0) return 0
      try {
        return await api.startRemoteSelectionDownload(peerId, items)
      } catch (err) {
        showToast(String(err))
        return 0
      }
    },
    [showToast],
  )

  return {
    openRemoteFile,
    listRemoteAccess,
    remoteAccessPreviewUrl,
    downloadRemoteFile,
    downloadRemoteSelection,
    prepareRemoteDrag,
    startRemoteDownload,
    startRemoteSelectionDownload,
  }
}
