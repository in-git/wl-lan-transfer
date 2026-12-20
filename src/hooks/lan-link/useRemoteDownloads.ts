import { useCallback, useRef, useState } from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import type {
  RemoteDownloadEvent,
  SharedActivityEntry,
  SharedDownloadEvent,
} from '../../types'

interface RemoteDownloadsDeps {
  showToast: (text: string) => void
}

/** 远程/共享下载任务与共享活动记录 */
export function useRemoteDownloads({ showToast }: RemoteDownloadsDeps) {
  const [remoteDownloads, setRemoteDownloads] = useState<Record<string, RemoteDownloadEvent>>({})
  const [sharedDownloads, setSharedDownloads] = useState<Record<string, SharedDownloadEvent>>({})
  const [sharedActivity, setSharedActivity] = useState<SharedActivityEntry[]>([])

  const sharedDownloadsRef = useRef<Record<string, SharedDownloadEvent>>({})
  const lastSharedToastRef = useRef(0)

  const handleRemoteDownload = useCallback(
    (event: RemoteDownloadEvent) => {
      setRemoteDownloads((prev) => ({ ...prev, [event.id]: event }))
      if (event.status === 'done') {
        showToast(t('status.downloadDone', { name: event.fileName }))
      } else if (event.status === 'failed') {
        showToast(event.error || t('status.downloadFailed', { name: event.fileName }))
      }
    },
    [showToast],
  )

  const handleSharedDownload = useCallback(
    (event: SharedDownloadEvent) => {
      const first = !sharedDownloadsRef.current[event.id]
      sharedDownloadsRef.current = { ...sharedDownloadsRef.current, [event.id]: event }
      setSharedDownloads((prev) => ({ ...prev, [event.id]: event }))
      const now = Date.now()
      if (
        first &&
        event.status === 'downloading' &&
        now - lastSharedToastRef.current > 1200
      ) {
        lastSharedToastRef.current = now
        showToast(
          t('status.peerDownloaded', {
            name: event.peerName || t('app.peerDevice'),
            file: event.fileName,
          }),
        )
      }
    },
    [showToast],
  )

  const handleSharedActivity = useCallback((entry: SharedActivityEntry) => {
    setSharedActivity((prev) => [...prev.slice(-199), entry])
  }, [])

  const pauseRemoteDownload = useCallback(
    (id: string) => {
      setRemoteDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'paused' } } : prev,
      )
      void api.pauseRemoteDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const resumeRemoteDownload = useCallback(
    (id: string) => {
      setRemoteDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'downloading' } } : prev,
      )
      void api.resumeRemoteDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const cancelRemoteDownload = useCallback(
    (id: string) => {
      setRemoteDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'canceled' } } : prev,
      )
      void api.cancelRemoteDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const pauseSharedDownload = useCallback(
    (id: string) => {
      setSharedDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'paused' } } : prev,
      )
      void api.pauseSharedDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const resumeSharedDownload = useCallback(
    (id: string) => {
      setSharedDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'downloading' } } : prev,
      )
      void api.resumeSharedDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const cancelSharedDownload = useCallback(
    (id: string) => {
      setSharedDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'canceled' } } : prev,
      )
      void api.cancelSharedDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const dismissRemoteDownload = useCallback((id: string) => {
    setRemoteDownloads((prev) => {
      if (!prev[id]) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  const dismissSharedDownload = useCallback((id: string) => {
    sharedDownloadsRef.current = Object.fromEntries(
      Object.entries(sharedDownloadsRef.current).filter(([key]) => key !== id),
    )
    setSharedDownloads((prev) => {
      if (!prev[id]) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  return {
    remoteDownloads,
    sharedDownloads,
    sharedActivity,
    handleRemoteDownload,
    handleSharedDownload,
    handleSharedActivity,
    pauseRemoteDownload,
    resumeRemoteDownload,
    cancelRemoteDownload,
    dismissRemoteDownload,
    pauseSharedDownload,
    resumeSharedDownload,
    cancelSharedDownload,
    dismissSharedDownload,
  }
}
