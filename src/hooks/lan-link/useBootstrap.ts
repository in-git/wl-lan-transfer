import { useCallback, useEffect, type MutableRefObject } from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { groupHistory } from '../../lib/conversations'
import type {
  AppSummary,
  ChatMessage,
  Peer,
  SelfInfo,
  TrustedPeer,
} from '../../types'

interface BootstrapDeps {
  showToast: (text: string) => void
  self: SelfInfo | null
  setSelf: (info: SelfInfo) => void
  setPeers: (peers: Peer[]) => void
  setByPeer: (history: Record<string, ChatMessage[]>) => void
  setSummary: (summary: AppSummary) => void
  setTrustedPeers: (peers: TrustedPeer[]) => void
  trustedRef: MutableRefObject<TrustedPeer[]>
  setPrefill: (value: string) => void
  setPrefillDownloadDir: (value: string) => void
  setConfigReady: (value: boolean) => void
  startingRef: MutableRefObject<boolean>
  autoStarted: MutableRefObject<boolean>
  setStarting: (value: boolean) => void
}

/** 应用启动、配置读取与全局设置（昵称/接收目录/重置/打开接收目录） */
export function useBootstrap({
  showToast,
  self,
  setSelf,
  setPeers,
  setByPeer,
  setSummary,
  setTrustedPeers,
  trustedRef,
  setPrefill,
  setPrefillDownloadDir,
  setConfigReady,
  startingRef,
  autoStarted,
  setStarting,
}: BootstrapDeps) {
  const start = useCallback(
    async (nickname: string, downloadDir?: string) => {
      if (startingRef.current) return
      startingRef.current = true
      setStarting(true)
      try {
        const info = await api.startApp(nickname, downloadDir)
        // 启动只取标量摘要：收藏列表、便签正文都在打开对应视图时才拉取。
        // 摘要失败不影响启动，界面按 0 计数显示。
        const [peerList, summaries, trusted, summary] = await Promise.all([
          api.getPeers(),
          api.getHistorySummaries(),
          api.getTrustedPeers(),
          api.getAppSummary().catch(() => null),
        ])
        setSelf(info)
        setPeers(peerList)
        setByPeer(groupHistory(summaries))
        if (summary) setSummary(summary)
        trustedRef.current = trusted
        setTrustedPeers(trusted)
      } catch (err) {
        showToast(String(err))
      } finally {
        startingRef.current = false
        setStarting(false)
      }
    },
    [
      autoStarted,
      setByPeer,
      setPeers,
      setSelf,
      setStarting,
      setSummary,
      setTrustedPeers,
      showToast,
      startingRef,
      trustedRef,
    ],
  )

  useEffect(() => {
    let alive = true
    api
      .getConfig()
      .then((config) => {
        if (!alive) return
        const nickname = config.nickname.trim()
        setPrefill(nickname)
        setPrefillDownloadDir(config.downloadDir || '')
        setConfigReady(true)
        if (nickname && !autoStarted.current) {
          autoStarted.current = true
          void start(nickname)
        }
      })
      .catch(() => {
        if (alive) setConfigReady(true)
      })
    return () => {
      alive = false
    }
  }, [autoStarted, setConfigReady, setPrefill, setPrefillDownloadDir, start])

  const refreshPeers = useCallback(async () => {
    try {
      setPeers(await api.getPeers())
      showToast(t('status.rescanDone'))
    } catch (err) {
      showToast(String(err))
    }
  }, [setPeers, showToast])

  const openDownloadDir = useCallback(() => {
    if (!self) return
    api.openPath(self.downloadDir).catch(() => showToast(t('status.receiveDirMissing')))
  }, [self, showToast])

  const openPeerFolder = useCallback(
    async (peerId: string, peerName: string) => {
      try {
        const path = (await api.peerFolderInfo(peerId)) ?? (await api.ensurePeerFolder(peerId, peerName))
        await api.openPath(path)
      } catch {
        showToast(t('status.receiveDirMissing'))
      }
    },
    [showToast],
  )

  const setDownloadDir = useCallback(
    async (path: string) => {
      const info = await api.setDownloadDir(path)
      setSelf(info)
      showToast(t('status.receiveDirUpdated'))
    },
    [setSelf, showToast],
  )

  const setNickname = useCallback(
    async (nickname: string) => {
      const info = await api.setNickname(nickname)
      setSelf(info)
      showToast(t('status.nicknameUpdated'))
    },
    [setSelf, showToast],
  )

  const resetApp = useCallback(async (deleteFiles: boolean) => {
    try {
      await api.resetApp(deleteFiles)
    } catch (err) {
      showToast(String(err))
    }
  }, [showToast])

  return {
    start,
    refreshPeers,
    openDownloadDir,
    openPeerFolder,
    setDownloadDir,
    setNickname,
    resetApp,
  }
}
