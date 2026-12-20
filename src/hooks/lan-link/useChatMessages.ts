import { useCallback, useEffect, useRef, useState } from 'react'

import { api } from '../../lib/api'
import type { ChatMessage, DropRequest } from '../../types'
import { useChatBatches } from './useChatBatches'
import { useChatDeletion } from './useChatDeletion'
import { useChatFavorites } from './useChatFavorites'
import { useChatMessageSync } from './useChatMessageSync'
import { useChatSession } from './useChatSession'
import { useChatTransferSync } from './useChatTransferSync'

interface ChatMessagesDeps {
  showToast: (text: string) => void
  /** 清空指定设备的共享系统提示 */
  clearNotices: (peerId: string) => void
  setDropRequest: (request: DropRequest | null) => void
}

/** 聊天消息域门面：组合消息状态、批次摘要、会话分页、收藏与删除操作 */
export function useChatMessages({ showToast, clearNotices, setDropRequest }: ChatMessagesDeps) {
  const favorites = useChatFavorites({ showToast })
  const { refreshFavorites, refreshSummary } = favorites

  const [byPeer, setByPeer] = useState<Record<string, ChatMessage[]>>({})
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  /** 分页加载的历史消息只写入 chatMessages，不进 byPeer；删除确认需要从这里补查 */
  const chatMessagesRef = useRef<ChatMessage[]>([])
  chatMessagesRef.current = chatMessages
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [activePeerId, setActivePeerId] = useState<string | null>(null)
  const [unread, setUnread] = useState<Record<string, number>>({})
  /** 未读只看本次运行期间到达的消息：早于此刻的消息属于历史（启动恢复/状态扫描重播），不再计未读 */
  const sessionStartedAt = useRef(Date.now())
  /** 已处理过的入站消息 id：同一条消息的创建 / 完成 / 恢复 / 失败广播只处理一次 */
  const unreadSeenRef = useRef<Set<string>>(new Set())

  const activeRef = useRef<string | null>(null)
  const byPeerRef = useRef<Record<string, ChatMessage[]>>({})
  const pagePeerRef = useRef<string | null>(null)
  const loadingPageRef = useRef(false)
  /** 已在本次会话加载过初始页的设备：重复进入同一设备时不再重复请求 get_history_page */
  const initialLoadedPeerRef = useRef<string | null>(null)
  /** 被并发请求挡下的首页加载：当前请求结束后补发，避免切设备后首页丢失 */
  const pendingInitialRef = useRef<string | null>(null)
  /** 自引用：请求 finally 中补发首页时复用最新回调 */
  const loadPageRef = useRef<
    ((peerId: string, beforeId: string | null, more: boolean) => void) | null
  >(null)

  // activeRef 由 openChat / closeChat 同步写入，作为进入会话防重入的唯一依据。
  // 不要再随 activePeerId state 反向覆盖：那会让 ref 在两次 openChat 之间被重置，
  // 使 openChat 的防重入闸失效，进入同一设备时 loadPage / inspect_files 各发两次。

  useEffect(() => {
    byPeerRef.current = byPeer
  }, [byPeer])

  const batches = useChatBatches({
    activePeerId,
    activeRef,
    setByPeer,
    setChatMessages,
  })
  const {
    batchFiles,
    batchFilesRef,
    batchMessagesRef,
    batchOrderCacheRef,
    dismissedBatchesRef,
    setBatchFiles,
    noteBatchMessages,
    applyBatchSummary,
    handleBatchRemoved,
    handleBatchRetrying,
    removeMessagesFromBatches,
    clearBatchMessages,
    clearAllBatches,
    mergePageBatches,
  } = batches

  const transfer = useChatTransferSync({
    activeRef,
    byPeerRef,
    setByPeer,
    setChatMessages,
    noteBatchMessages,
  })

  const sync = useChatMessageSync({
    clearNotices,
    refreshFavorites,
    activeRef,
    setByPeer,
    setChatMessages,
    setUnread,
    sessionStartedAt,
    unreadSeenRef,
    setHasMore,
    setLoadFailed,
    dismissedBatchesRef,
    noteBatchMessages,
    removeMessagesFromBatches,
    clearAllBatches,
  })
  const {
    upsertMessage,
    upsertSnapshot,
    upsertSnapshots,
    handleIncoming,
    handleIncomingBatch,
    handleRemoved,
    handleRemovedMany,
    handleCleared,
  } = sync

  const session = useChatSession({
    showToast,
    setDropRequest,
    activeRef,
    setActivePeerId,
    pagePeerRef,
    loadingPageRef,
    initialLoadedPeerRef,
    pendingInitialRef,
    loadPageRef,
    hasMore,
    setHasMore,
    setLoadingMore,
    loadFailed,
    setLoadFailed,
    chatMessages,
    setChatMessages,
    setUnread,
    batchFiles,
    dismissedBatchesRef,
    clearBatchMessages,
    mergePageBatches,
  })
  const { loadMoreMessages, openChat, closeChat } = session

  const deletion = useChatDeletion({
    showToast,
    refreshSummary,
    activeRef,
    byPeerRef,
    chatMessagesRef,
    setChatMessages,
    batchFilesRef,
    batchMessagesRef,
    batchOrderCacheRef,
    dismissedBatchesRef,
    setBatchFiles,
    handleRemoved,
    handleRemovedMany,
    handleBatchRemoved,
    upsertSnapshots,
    handleCleared,
    closeChat,
  })
  const {
    deletingIds,
    deletingBatchIds,
    deleteMessage,
    deleteMessages,
    dismissBatch,
    deleteBatch,
    clearMessages,
    deleteOfflineConversation,
  } = deletion

  /** 扫描文件状态：把中断 / 长时间无进展的传输标记为失败 */
  const scanFileStatuses = useCallback(async () => {
    try {
      const files = await api.scanFileStatuses()
      if (files.length === 0) return
      // 一次合并整批扫描结果；逐条 upsert 在上万文件时是 O(n²)
      upsertSnapshots(files)
      refreshFavorites()
    } catch {
      /* 扫描失败时保持现状 */
    }
  }, [refreshFavorites, upsertSnapshots])

  return {
    byPeer,
    chatMessages,
    hasMore,
    loadingMore,
    loadFailed,
    deletingIds,
    deletingBatchIds,
    favoriteFiles: favorites.favoriteFiles,
    batchFavorites: favorites.batchFavorites,
    favoriteBatchIds: favorites.favoriteBatchIds,
    setBatchFavorites: favorites.setBatchFavorites,
    setFavoriteBatchIds: favorites.setFavoriteBatchIds,
    loadBatchFavorites: favorites.loadBatchFavorites,
    summary: favorites.summary,
    setSummary: favorites.setSummary,
    refreshSummary,
    refreshFavorites,
    setFavoritesVisible: favorites.setFavoritesVisible,
    batchFiles,
    activePeerId,
    unread,
    activeRef,
    byPeerRef,
    setByPeer,
    setFavoriteFiles: favorites.setFavoriteFiles,
    upsertMessage,
    upsertSnapshot,
    upsertSnapshots,
    handleIncoming,
    handleIncomingBatch,
    handleTransfer: transfer.handleTransfer,
    handleTransfers: transfer.handleTransfers,
    handleRemoved,
    handleRemovedMany,
    handleBatchRemoved,
    handleBatchRetrying,
    applyBatchSummary,
    handleCleared,
    loadMoreMessages,
    openChat,
    closeChat,
    deleteMessage,
    deleteMessages,
    deleteBatch,
    dismissBatch,
    clearMessages,
    deleteOfflineConversation,
    collectFavoriteFiles: favorites.collectFavoriteFiles,
    loadFavoriteFiles: favorites.loadFavoriteFiles,
    scanFileStatuses,
  }
}
