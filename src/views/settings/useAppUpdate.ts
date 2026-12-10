import { useEffect, useState } from 'react'
import { listenShared as listen } from '../../lib/tauriEvents'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import type { PcUpdateInfo } from '../../types'
import { isAndroid } from './ui'

/** 关于页应用更新：打开设置时自动检查 + 下载进度监听 + 手动检查/安装 */
export function useAppUpdate({ open }: { open: boolean }) {
  const t = useT()
  const [updateInfo, setUpdateInfo] = useState<PcUpdateInfo | null>(null)
  const [updateChecked, setUpdateChecked] = useState(false)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateMessage, setUpdateMessage] = useState('')

  useEffect(() => {
    if (!open || isAndroid) return
    setUpdateInfo(null)
    setUpdateChecked(false)
    setUpdateMessage('')
    let cancelled = false
    void api
      .checkUpdate()
      .then((info) => {
        if (cancelled) return
        setUpdateInfo(info)
        setUpdateChecked(true)
      })
      .catch(() => {
        if (!cancelled) setUpdateChecked(true)
      })
    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    if (!open || isAndroid) return
    let unlisten: (() => void) | undefined
    void listen<{ transferred: number; total: number; stage: string }>('update-progress', (event) => {
      if (event.payload.stage === 'downloading' && event.payload.total > 0) {
        const percent = Math.min(100, Math.round((event.payload.transferred / event.payload.total) * 100))
        setUpdateMessage(t('settings.update.downloading', { percent }))
      } else if (event.payload.stage === 'restarting') {
        setUpdateMessage(t('settings.update.restarting'))
      }
    }).then((stop) => {
      unlisten = stop
    })
    return () => unlisten?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const handleCheckUpdate = async () => {
    setUpdateBusy(true)
    setUpdateMessage(t('settings.update.checking'))
    try {
      const info = await api.checkUpdate()
      setUpdateInfo(info)
      setUpdateChecked(true)
      setUpdateMessage(info ? '' : t('settings.about.upToDate'))
    } catch (err) {
      setUpdateMessage(String(err))
    } finally {
      setUpdateBusy(false)
    }
  }

  const handleInstallUpdate = async () => {
    if (!updateInfo) return
    setUpdateBusy(true)
    setUpdateMessage(t('settings.update.preparing'))
    try {
      await api.installUpdate(updateInfo)
    } catch (err) {
      setUpdateMessage(String(err))
      setUpdateBusy(false)
    }
  }

  return {
    updateInfo,
    updateChecked,
    updateBusy,
    updateMessage,
    handleCheckUpdate,
    handleInstallUpdate,
  }
}
