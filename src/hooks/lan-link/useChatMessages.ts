import { useCallback, useEffect, useRef, useState } from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { mergeMessage, mergeMessages } from '../../lib/conversations'
import {
  isShadowPeer,
  loadShadowMessages,
  loadShadowPeers,
  saveShadowMessages,
} from '../../lib/shadowPeers'
import type {
  ChatMessage,
  DropRequest,
  MessagesClearedEvent,
  TransferEvent,
} from '../../types'
import { PAGE_SIZE } from './constants'

interface ChatMessagesDeps {
  showToast: (text: string) => void
  /** 清空指定设备的共享系统提示 */
  clearNotices: (peerId: string) => void
  setDropRequest: (request: DropRequest | null) => void
}

/** 聊天消息、未读、收藏文件与历史分页 */
export function useChatMessages({ showToast, clearNotices, setDropRequest }: ChatMessagesDeps) {
  const [byPeer, setByPeer] = useState<Record<string, ChatMessage[]>>({})
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [favoriteFiles, setFavoriteFiles] = useState<ChatMessage[]>([])
  const [activePeerId, setActivePeerId] = useState<string | null>(null)
  const [unread, setUnread] = useState<Record<string, number>>({})

  const activeRef = useRef<string | null>(null)
  const byPeerRef = useRef<Record<string, ChatMessage[]>>({})
  const pagePeerRef = useRef<string | null>(null)
  const loadingPageRef = useRef(false)

  useEffect(() => {
    activeRef.current = activePeerId
  }, [activePeerId])

  useEffect(() => {
    byPeerRef.current = byPeer
  }, [byPeer])

  const upsertMessage = useCallback((message: ChatMessage) => {
    setByPeer((prev) => ({
      ...prev,
      [message.peerId]: mergeMessage(prev[message.peerId], message),
    }))
    if (message.peerId === activeRef.current) {
      setChatMessages((prev) => mergeMessage(prev, message))
    }
  }, [])

  /** 合并创建时的消息快照：本地已是终态（done/failed）时忽略，避免回退成"发送中" */
  const upsertSnapshot = useCallback((message: ChatMessage) => {
    const apply = (list?: ChatMessage[]) => {
      const current = list?.find((item) => item.id === message.id)
      if (current && (current.status === 'done' || current.status === 'failed')) return list
      return mergeMessage(list, message)
    }
    setByPeer((prev) => ({
      ...prev,
      [message.peerId]: apply(prev[message.peerId]) ?? [],
    }))
    if (message.peerId === activeRef.current) {
      setChatMessages((prev) => apply(prev) ?? prev)
    }
  }, [])

  /** 批量合并创建时的消息快照：一次 setState 处理整批，避免上千文件逐条更新 */
  const upsertSnapshots = useCallback((messages: ChatMessage[]) => {
    if (messages.length === 0) return
    const groups = new Map<string, ChatMessage[]>()
    for (const message of messages) {
      const list = groups.get(message.peerId)
      if (list) list.push(message)
      else groups.set(message.peerId, [message])
    }
    setByPeer((prev) => {
      let next = prev
      for (const [peerId, batch] of groups) {
        const current = next[peerId]
        const statusById = new Map(current?.map((item) => [item.id, item.status]) ?? [])
        const eligible = batch.filter(
          (item) => statusById.get(item.id) !== 'done' && statusById.get(item.id) !== 'failed',
        )
        if (eligible.length === 0) continue
        next = { ...next, [peerId]: mergeMessages(current, eligible) }
      }
      return next
    })
    const active = activeRef.current
    const activeBatch = active ? groups.get(active) : undefined
    if (activeBatch) {
      setChatMessages((prev) => {
        const statusById = new Map(prev.map((item) => [item.id, item.status]))
        const eligible = activeBatch.filter(
          (item) => statusById.get(item.id) !== 'done' && statusById.get(item.id) !== 'failed',
        )
        return eligible.length ? mergeMessages(prev, eligible) : prev
      })
    }
  }, [])

  const handleIncoming = useCallback(
    (message: ChatMessage) => {
      upsertMessage(message)
      const isFinal =
        message.kind === 'text' || message.status === 'done' || message.status === 'failed'
      if (message.direction === 'in' && isFinal && activeRef.current !== message.peerId) {
        setUnread((prev) => ({ ...prev, [message.peerId]: (prev[message.peerId] ?? 0) + 1 }))
      }
    },
    [upsertMessage],
  )

  /** 批量入站/出站消息：一次 setState 合并整批，避免上万文件逐条触发重渲染 */
  const handleIncomingBatch = useCallback(
    (batch: ChatMessage[]) => {
      if (batch.length === 0) return
      upsertSnapshots(batch)
      const active = activeRef.current
      const counts: Record<string, number> = {}
      for (const message of batch) {
        const isFinal =
          message.kind === 'text' || message.status === 'done' || message.status === 'failed'
        if (message.direction === 'in' && isFinal && active !== message.peerId) {
          counts[message.peerId] = (counts[message.peerId] ?? 0) + 1
        }
      }
      if (Object.keys(counts).length === 0) return
      setUnread((prev) => {
        const next = { ...prev }
        for (const [peerId, count] of Object.entries(counts)) {
          next[peerId] = (next[peerId] ?? 0) + count
        }
        return next
      })
    },
    [upsertSnapshots],
  )

  const pendingTransfersRef = useRef(new Map<string, TransferEvent>())
  const transferFrameRef = useRef<number | null>(null)

  /** 把一帧内累积的进度事件合并成一次状态更新 */
  const flushTransfers = useCallback(() => {
    transferFrameRef.current = null
    const pending = pendingTransfersRef.current
    if (pending.size === 0) return
    pendingTransfersRef.current = new Map()
    const updates = Array.from(pending.values())
    setByPeer((prev) => {
      let next = prev
      for (const transfer of updates) {
        const list = next[transfer.peerId]
        if (!list) continue
        let changed = false
        const updated = list.map((item) => {
          if (item.id !== transfer.id) return item
          changed = true
          return {
            ...item,
            transferred: transfer.transferred,
            fileSize: item.fileSize ?? transfer.size,
            status: transfer.status as ChatMessage['status'],
          }
        })
        if (changed) next = { ...next, [transfer.peerId]: updated }
      }
      return next
    })
    const active = activeRef.current
    if (!active) return
    const activeUpdates = updates.filter((transfer) => transfer.peerId === active)
    if (activeUpdates.length === 0) return
    setChatMessages((prev) => {
      const byId = new Map(activeUpdates.map((transfer) => [transfer.id, transfer]))
      let changed = false
      const updated = prev.map((item) => {
        const transfer = byId.get(item.id)
        if (!transfer) return item
        changed = true
        return {
          ...item,
          transferred: transfer.transferred,
          fileSize: item.fileSize ?? transfer.size,
          status: transfer.status as ChatMessage['status'],
        }
      })
      return changed ? updated : prev
    })
  }, [])

  const handleTransfer = useCallback(
    (transfer: TransferEvent) => {
      pendingTransfersRef.current.set(transfer.id, transfer)
      if (transferFrameRef.current !== null) return
      transferFrameRef.current = requestAnimationFrame(() => flushTransfers())
    },
    [flushTransfers],
  )

  const handleRemoved = useCallback((id: string) => {
    setByPeer((prev) => {
      const next: typeof prev = {}
      let changed = false
      for (const [peerId, list] of Object.entries(prev)) {
        const filtered = list.filter((message) => message.id !== id)
        if (filtered.length !== list.length) changed = true
        next[peerId] = filtered
      }
      return changed ? next : prev
    })
    setChatMessages((prev) => {
      const filtered = prev.filter((message) => message.id !== id)
      return filtered.length === prev.length ? prev : filtered
    })
    void api.getFavoriteFiles().then(setFavoriteFiles).catch(() => {})
  }, [])

  const handleCleared = useCallback(
    ({ peerId, messages }: MessagesClearedEvent) => {
      setByPeer((prev) => {
        if (messages.length === 0) {
          if (!(peerId in prev)) return prev
          const next = { ...prev }
          delete next[peerId]
          return next
        }
        return { ...prev, [peerId]: messages }
      })
      setUnread((prev) => (prev[peerId] ? { ...prev, [peerId]: 0 } : prev))
      clearNotices(peerId)
      if (activeRef.current === peerId) {
        setChatMessages(messages)
        setHasMore(false)
      }
      void api.getFavoriteFiles().then(setFavoriteFiles).catch(() => {})
    },
    [clearNotices],
  )

  const loadPage = useCallback(
    async (peerId: string, beforeId: string | null, more: boolean) => {
      if (isShadowPeer(peerId)) return
      if (loadingPageRef.current || pagePeerRef.current !== peerId) return
      loadingPageRef.current = true
      setLoadingMore(true)
      try {
        const page = await api.getHistoryPage(peerId, beforeId, PAGE_SIZE)
        if (pagePeerRef.current !== peerId) return
        setChatMessages((prev) => {
          if (!more) return page.messages
          const merged = [...prev]
          const ids = new Set(merged.map((message) => message.id))
          for (const message of page.messages) {
            if (!ids.has(message.id)) merged.push(message)
          }
          merged.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
          return merged
        })
        setHasMore(page.hasMore)
      } catch (err) {
        showToast(String(err))
      } finally {
        loadingPageRef.current = false
        setLoadingMore(false)
      }
    },
    [showToast],
  )

  const loadMoreMessages = useCallback(() => {
    const peerId = activeRef.current
    if (!peerId || !hasMore || loadingPageRef.current) return
    const oldest = chatMessages[0]?.id
    if (!oldest) return
    void loadPage(peerId, oldest, true)
  }, [chatMessages, hasMore, loadPage])

  const openChat = useCallback(
    (peerId: string) => {
      if (activeRef.current === peerId) return
      setActivePeerId(peerId)
      setUnread((prev) => (prev[peerId] ? { ...prev, [peerId]: 0 } : prev))
      pagePeerRef.current = peerId
      setDropRequest(null)
      if (isShadowPeer(peerId)) {
        setChatMessages(loadShadowMessages(peerId))
        setHasMore(false)
        return
      }
      setChatMessages([])
      setHasMore(false)
      void loadPage(peerId, null, false)
    },
    [loadPage, setDropRequest],
  )

  const closeChat = useCallback(() => {
    activeRef.current = null
    pagePeerRef.current = null
    setActivePeerId(null)
    setChatMessages([])
    setHasMore(false)
    setDropRequest(null)
  }, [setDropRequest])

  const deleteMessage = useCallback(
    async (id: string, peerId: string, recall: boolean) => {
      if (isShadowPeer(peerId)) {
        saveShadowMessages(
          peerId,
          loadShadowMessages(peerId).filter((message) => message.id !== id),
        )
        handleRemoved(id)
        return
      }
      try {
        await api.deleteMessage(id, peerId, recall)
        handleRemoved(id)
      } catch (err) {
        showToast(String(err))
      }
    },
    [handleRemoved, showToast],
  )

  const clearMessages = useCallback(
    async (peerId: string, deleteFiles = false) => {
      if (isShadowPeer(peerId)) {
        saveShadowMessages(peerId, [])
        handleCleared({ peerId, messages: [] })
        showToast(t('status.chatCleared'))
        return
      }
      try {
        const remaining = await api.clearMessages(peerId, true)
        if (deleteFiles) await api.deletePeerFolder(peerId)
        handleCleared({ peerId, messages: remaining })
        showToast(t('status.chatCleared'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [handleCleared, showToast],
  )

  const deleteOfflineConversation = useCallback(
    async (peerId: string, deleteFolder = false) => {
      try {
        const remaining = await api.clearMessages(peerId, false)
        if (deleteFolder) await api.deletePeerFolder(peerId)
        handleCleared({ peerId, messages: remaining })
        if (activeRef.current === peerId) closeChat()
        showToast(t('status.offlineChatDeleted'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [closeChat, handleCleared, showToast],
  )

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

  /** 扫描文件状态：把中断 / 长时间无进展的传输标记为失败 */
  const scanFileStatuses = useCallback(async () => {
    try {
      const files = await api.scanFileStatuses()
      files.forEach(upsertMessage)
      if (files.length > 0) setFavoriteFiles(await collectFavoriteFiles())
    } catch { /* 扫描失败时保持现状 */ }
  }, [upsertMessage, collectFavoriteFiles])

  return {
    byPeer,
    chatMessages,
    hasMore,
    loadingMore,
    favoriteFiles,
    activePeerId,
    unread,
    activeRef,
    byPeerRef,
    setByPeer,
    setFavoriteFiles,
    upsertMessage,
    upsertSnapshot,
    upsertSnapshots,
    handleIncoming,
    handleIncomingBatch,
    handleTransfer,
    handleRemoved,
    handleCleared,
    loadMoreMessages,
    openChat,
    closeChat,
    deleteMessage,
    clearMessages,
    deleteOfflineConversation,
    collectFavoriteFiles,
    loadFavoriteFiles,
    scanFileStatuses,
  }
}
