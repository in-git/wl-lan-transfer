import { useCallback, useEffect, type MutableRefObject } from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { groupHistory } from '../../lib/conversations'
import type {
  ChatMessage,
  Note,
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
  setFavoriteFiles: (files: ChatMessage[]) => void
  setNotes: (notes: Note[]) => void
  collectFavoriteFiles: () => Promise<ChatMessage[]>
  migrateFavoriteNotes: (favorites: ChatMessage[], existing: Note[]) => Promise<Note[]>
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
  setFavoriteFiles,
  setNotes,
  collectFavoriteFiles,
  migrateFavoriteNotes,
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
        const [peerList, summaries, favorites, trusted, storedNotes] = await Promise.all([
          api.getPeers(),
          api.getHistorySummaries(),
          collectFavoriteFiles(),
          api.getTrustedPeers(),
          api.getNotes(),
        ])
        setSelf(info)
        setPeers(peerList)
        setByPeer(groupHistory(summaries))
        setFavoriteFiles(favorites)
        setNotes(await migrateFavoriteNotes(favorites, storedNotes))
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
      collectFavoriteFiles,
      migrateFavoriteNotes,
      setByPeer,
      setFavoriteFiles,
      setNotes,
      setPeers,
      setSelf,
      setStarting,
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

  const resetApp = useCallback(async () => {
    try {
      await api.resetApp()
    } catch (err) {
      showToast(String(err))
    }
  }, [showToast])

  return {
    start,
    refreshPeers,
    openDownloadDir,
    setDownloadDir,
    setNickname,
    resetApp,
  }
}
