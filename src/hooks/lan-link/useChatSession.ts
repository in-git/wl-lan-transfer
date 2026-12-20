import {
  useCallback,
  useEffect,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'

import { api } from '../../lib/api'
import { mergeMessages } from '../../lib/conversations'
import { isShadowPeer, loadShadowMessages } from '../../lib/shadowPeers'
import type { BatchSummary, ChatMessage, DropRequest } from '../../types'

/** 聊天历史分页大小 */
const PAGE_SIZE = 30

interface ChatSessionDeps {
  showToast: (text: string) => void
  setDropRequest: (request: DropRequest | null) => void
  activeRef: MutableRefObject<string | null>
  setActivePeerId: Dispatch<SetStateAction<string | null>>
  pagePeerRef: MutableRefObject<string | null>
  loadingPageRef: MutableRefObject<boolean>
  /** 已在本次会话加载过初始页的设备：重复进入同一设备时不再重复请求 get_history_page */
  initialLoadedPeerRef: MutableRefObject<string | null>
  /** 被并发请求挡下的首页加载：当前请求结束后补发，避免切设备后首页丢失 */
  pendingInitialRef: MutableRefObject<string | null>
  /** 自引用：请求 finally 中补发首页时复用最新回调 */
  loadPageRef: MutableRefObject<
    ((peerId: string, beforeId: string | null, more: boolean) => void) | null
  >
  hasMore: boolean
  setHasMore: Dispatch<SetStateAction<boolean>>
  setLoadingMore: Dispatch<SetStateAction<boolean>>
  loadFailed: boolean
  setLoadFailed: Dispatch<SetStateAction<boolean>>
  chatMessages: ChatMessage[]
  setChatMessages: Dispatch<SetStateAction<ChatMessage[]>>
  setUnread: Dispatch<SetStateAction<Record<string, number>>>
  batchFiles: Record<string, BatchSummary>
  /** 已在界面上删除 / 取消的批次：不再从历史分页里带回来 */
  dismissedBatchesRef: MutableRefObject<Set<string>>
  clearBatchMessages: () => void
  mergePageBatches: (pageBatches: BatchSummary[]) => void
}

/** 会话切换、历史分页与未读清零 */
export function useChatSession({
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
}: ChatSessionDeps) {
  const loadPage = useCallback(
    async (peerId: string, beforeId: string | null, more: boolean) => {
      if (isShadowPeer(peerId)) return
      if (pagePeerRef.current !== peerId) return
      // 初始页幂等：同一设备的首页只请求一次；重复触发（重复进入 / 事件竞态）直接忽略。
      // 翻页（more=true）带不同 beforeId，不受此限制。
      if (!more && initialLoadedPeerRef.current === peerId) return
      // 上一条请求未结束时记下被挡下的首页，结束后补发，避免切设备后首页丢失。
      if (loadingPageRef.current) {
        if (!more) pendingInitialRef.current = peerId
        return
      }
      loadingPageRef.current = true
      setLoadingMore(true)
      setLoadFailed(false)
      try {
        const page = await api.getHistoryPage(peerId, beforeId, PAGE_SIZE)
        if (pagePeerRef.current !== peerId) return
        // 已在界面上删除 / 取消的批次不再从历史分页里带回来
        const dismissed = dismissedBatchesRef.current
        const pageBatches =
          dismissed.size > 0
            ? page.batches.filter((batch) => !dismissed.has(batch.batchId))
            : page.batches
        const pageMessages =
          dismissed.size > 0
            ? page.messages.filter(
                (message) => !message.batchId || !dismissed.has(message.batchId),
              )
            : page.messages
        if (pageBatches.length > 0) mergePageBatches(pageBatches)
        // 首页也按 id 合并：请求在途期间到达的实时消息不能被整表替换掉。
        setChatMessages((prev) => mergeMessages(prev, pageMessages))
        setHasMore(page.hasMore)
        setLoadFailed(false)
        if (!more) initialLoadedPeerRef.current = peerId
      } catch (err) {
        if (pagePeerRef.current === peerId) {
          setLoadFailed(true)
          showToast(String(err))
        }
      } finally {
        loadingPageRef.current = false
        setLoadingMore(false)
        const pending = pendingInitialRef.current
        pendingInitialRef.current = null
        if (pending && pending === pagePeerRef.current && initialLoadedPeerRef.current !== pending) {
          loadPageRef.current?.(pending, null, false)
        }
      }
    },
    [
      dismissedBatchesRef,
      initialLoadedPeerRef,
      loadPageRef,
      loadingPageRef,
      mergePageBatches,
      pagePeerRef,
      pendingInitialRef,
      setChatMessages,
      setHasMore,
      setLoadFailed,
      setLoadingMore,
      showToast,
    ],
  )

  useEffect(() => {
    loadPageRef.current = (peerId, beforeId, more) => {
      void loadPage(peerId, beforeId, more)
    }
  }, [loadPage, loadPageRef])

  const loadMoreMessages = useCallback((): boolean => {
    const peerId = activeRef.current
    if (!peerId || loadingPageRef.current) return false
    if (!hasMore) {
      // 首页失败后由按钮承担重试入口，即使期间已经收到实时消息也要补拉历史。
      if (!loadFailed) return false
      initialLoadedPeerRef.current = null
      void loadPage(peerId, null, false)
      return true
    }
    const oldest = chatMessages[0]
    if (!oldest) return false
    // file-grid 的预览文件已由摘要提供，用该批次最早的预览文件做游标，跳过整张宫格
    const batch = oldest.batchId ? batchFiles[oldest.batchId] : undefined
    const beforeId = batch && batch.previewFiles.length > 0 ? batch.previewFiles[0].id : oldest.id
    void loadPage(peerId, beforeId, true)
    return true
  }, [
    activeRef,
    batchFiles,
    chatMessages,
    hasMore,
    initialLoadedPeerRef,
    loadFailed,
    loadingPageRef,
    loadPage,
  ])

  const openChat = useCallback(
    (peerId: string) => {
      // 进入会话即视为已读：即使当前已停留在这个会话也要清零一次，避免残留未读
      setUnread((prev) => (prev[peerId] ? { ...prev, [peerId]: 0 } : prev))
      if (activeRef.current === peerId) return
      // 立即同步活动会话，避免切换瞬间到达的消息仍按"不在会话中"计未读
      activeRef.current = peerId
      setActivePeerId(peerId)
      pagePeerRef.current = peerId
      // 侧边栏切换不经过 closeChat，这里必须重置首页幂等标记，否则二次进入同一设备会被跳过。
      initialLoadedPeerRef.current = null
      pendingInitialRef.current = null
      setLoadFailed(false)
      setDropRequest(null)
      clearBatchMessages()
      if (isShadowPeer(peerId)) {
        setChatMessages(loadShadowMessages(peerId))
        setHasMore(false)
        return
      }
      setChatMessages([])
      setHasMore(false)
      void loadPage(peerId, null, false)
    },
    [
      activeRef,
      clearBatchMessages,
      initialLoadedPeerRef,
      loadPage,
      pagePeerRef,
      pendingInitialRef,
      setActivePeerId,
      setChatMessages,
      setDropRequest,
      setHasMore,
      setLoadFailed,
      setUnread,
    ],
  )

  const closeChat = useCallback(() => {
    activeRef.current = null
    pagePeerRef.current = null
    initialLoadedPeerRef.current = null
    pendingInitialRef.current = null
    setLoadFailed(false)
    setActivePeerId(null)
    setChatMessages([])
    setHasMore(false)
    setDropRequest(null)
    clearBatchMessages()
  }, [
    activeRef,
    clearBatchMessages,
    initialLoadedPeerRef,
    pagePeerRef,
    pendingInitialRef,
    setActivePeerId,
    setChatMessages,
    setDropRequest,
    setHasMore,
    setLoadFailed,
  ])

  return { loadMoreMessages, openChat, closeChat }
}
