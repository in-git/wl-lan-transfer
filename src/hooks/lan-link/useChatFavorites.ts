import { useCallback, useEffect, useRef, useState } from 'react'

import { api } from '../../lib/api'
import { loadShadowMessages, loadShadowPeers } from '../../lib/shadowPeers'
import type { AppSummary, BatchFavorite, ChatMessage } from '../../types'

interface ChatFavoritesDeps {
  showToast: (text: string) => void
}

/** 收藏文件、批次收藏与收藏/便签/信任计数摘要 */
export function useChatFavorites({ showToast }: ChatFavoritesDeps) {
  const [favoriteFiles, setFavoriteFiles] = useState<ChatMessage[]>([])
  /** 批次级收藏：一批文件只对应一条记录，列表只在收藏页可见时拉取 */
  const [batchFavorites, setBatchFavorites] = useState<BatchFavorite[]>([])
  /** 已收藏的批次 id，聊天宫格只靠它判断星标状态 */
  const [favoriteBatchIds, setFavoriteBatchIds] = useState<Set<string>>(() => new Set())
  /** 收藏/便签/信任的计数摘要：启动与事件后只取标量，不拉列表 */
  const [summary, setSummary] = useState<AppSummary | null>(null)
  /** 收藏视图是否打开：只有打开时才需要重拉完整收藏列表 */
  const favoritesVisibleRef = useRef(false)

  const setFavoritesVisible = useCallback((visible: boolean) => {
    favoritesVisibleRef.current = visible
  }, [])

  const refreshSummary = useCallback(async () => {
    try {
      setSummary(await api.getAppSummary())
    } catch {
      /* 计数失败不阻断界面 */
    }
  }, [])

  /** 收藏变化后：计数必刷，列表仅在收藏页可见时重拉 */
  const refreshFavorites = useCallback(() => {
    if (favoritesVisibleRef.current) {
      void api.getFavoriteFiles().then(setFavoriteFiles).catch(() => {})
    }
    void api.getBatchFavoriteIds().then((ids) => setFavoriteBatchIds(new Set(ids))).catch(() => {})
    void refreshSummary()
  }, [refreshSummary])

  /** 收藏页打开时拉取完整的批次收藏记录（含展示快照） */
  const loadBatchFavorites = useCallback(async () => {
    try {
      const list = await api.getBatchFavorites()
      setBatchFavorites(list)
      setFavoriteBatchIds(new Set(list.map((item) => item.batchId)))
    } catch {
      /* 列表失败时保持现状 */
    }
  }, [])

  // 启动只取已收藏批次 id，让聊天宫格立即显示正确星标
  useEffect(() => {
    void api
      .getBatchFavoriteIds()
      .then((ids) => setFavoriteBatchIds(new Set(ids)))
      .catch(() => {})
  }, [])

  /** 收藏列表：后端持久化收藏 + 本机影分身收藏 */
  const collectFavoriteFiles = useCallback(async () => {
    const backend = await api.getFavoriteFiles()
    const shadowFavorites = loadShadowPeers()
      .flatMap((peer) => loadShadowMessages(peer.id))
      .filter((message) => message.favorited)
    const ids = new Set(backend.map((message) => message.id))
    return [...backend, ...shadowFavorites.filter((message) => !ids.has(message.id))]
  }, [])

  const loadFavoriteFiles = useCallback(async () => {
    try {
      setFavoriteFiles(await collectFavoriteFiles())
    } catch (err) {
      showToast(String(err))
    }
  }, [collectFavoriteFiles, showToast])

  return {
    favoriteFiles,
    setFavoriteFiles,
    batchFavorites,
    setBatchFavorites,
    favoriteBatchIds,
    setFavoriteBatchIds,
    summary,
    setSummary,
    refreshSummary,
    refreshFavorites,
    setFavoritesVisible,
    loadBatchFavorites,
    collectFavoriteFiles,
    loadFavoriteFiles,
  }
}
