import {
  useCallback,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'

import { mergeMessage, mergeMessages } from '../../lib/conversations'
import type { ChatMessage, MessagesClearedEvent } from '../../types'
import { keepTerminalFields } from './chatMessageHelpers'

interface ChatMessageSyncDeps {
  /** 清空指定设备的共享系统提示 */
  clearNotices: (peerId: string) => void
  refreshFavorites: () => void
  activeRef: MutableRefObject<string | null>
  setByPeer: Dispatch<SetStateAction<Record<string, ChatMessage[]>>>
  setChatMessages: Dispatch<SetStateAction<ChatMessage[]>>
  setUnread: Dispatch<SetStateAction<Record<string, number>>>
  /** 未读只看本次运行期间到达的消息：早于此刻的消息属于历史（启动恢复/状态扫描重播），不再计未读 */
  sessionStartedAt: MutableRefObject<number>
  /** 已处理过的入站消息 id：同一条消息的创建 / 完成 / 恢复 / 失败广播只处理一次 */
  unreadSeenRef: MutableRefObject<Set<string>>
  setHasMore: Dispatch<SetStateAction<boolean>>
  setLoadFailed: Dispatch<SetStateAction<boolean>>
  /** 已在界面上删除 / 取消的批次：不再合并其后续消息 */
  dismissedBatchesRef: MutableRefObject<Set<string>>
  noteBatchMessages: (messages: ChatMessage[]) => void
  removeMessagesFromBatches: (removed: Set<string>) => void
  clearAllBatches: () => void
}

/** 入站消息、批量合并与消息移除事件的状态同步 */
export function useChatMessageSync({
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
}: ChatMessageSyncDeps) {
  const upsertMessage = useCallback((message: ChatMessage) => {
    // 本地已删除 / 取消的批次：后端随后回传的状态不再把卡片加回来
    if (message.batchId && dismissedBatchesRef.current.has(message.batchId)) return
    setByPeer((prev) => ({
      ...prev,
      [message.peerId]: mergeMessage(prev[message.peerId], message),
    }))
    if (message.peerId === activeRef.current) {
      setChatMessages((prev) => mergeMessage(prev, message))
    }
    noteBatchMessages([message])
  }, [activeRef, dismissedBatchesRef, noteBatchMessages, setByPeer, setChatMessages])

  /** 合并创建时的消息快照：本地已是终态（done/failed）时保留状态，只补全后端回传的路径 */
  const upsertSnapshot = useCallback((message: ChatMessage) => {
    if (message.batchId && dismissedBatchesRef.current.has(message.batchId)) return
    const apply = (list?: ChatMessage[]) => {
      const current = list?.find((item) => item.id === message.id)
      if (current && (current.status === 'done' || current.status === 'failed')) {
        return mergeMessage(list, keepTerminalFields(current, message))
      }
      return mergeMessage(list, message)
    }
    setByPeer((prev) => ({
      ...prev,
      [message.peerId]: apply(prev[message.peerId]) ?? [],
    }))
    if (message.peerId === activeRef.current) {
      setChatMessages((prev) => apply(prev) ?? prev)
    }
    noteBatchMessages([message])
  }, [activeRef, dismissedBatchesRef, noteBatchMessages, setByPeer, setChatMessages])

  /** 批量合并创建时的消息快照：一次 setState 处理整批，避免上千文件逐条更新 */
  const upsertSnapshots = useCallback((messages: ChatMessage[]) => {
    if (messages.length === 0) return
    // 已本地删除 / 取消的批次不再合并，避免卡片重新出现
    const dismissed = dismissedBatchesRef.current
    if (dismissed.size > 0) {
      messages = messages.filter((message) => !message.batchId || !dismissed.has(message.batchId))
      if (messages.length === 0) return
    }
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
        const byId = new Map(current?.map((item) => [item.id, item]) ?? [])
        const merged = batch.map((item) => {
          const existing = byId.get(item.id)
          if (existing && (existing.status === 'done' || existing.status === 'failed')) {
            return keepTerminalFields(existing, item)
          }
          return item
        })
        next = { ...next, [peerId]: mergeMessages(current, merged) }
      }
      return next
    })
    const active = activeRef.current
    const activeBatch = active ? groups.get(active) : undefined
    if (activeBatch) {
      setChatMessages((prev) => {
        const byId = new Map(prev.map((item) => [item.id, item]))
        const merged = activeBatch.map((item) => {
          const existing = byId.get(item.id)
          if (existing && (existing.status === 'done' || existing.status === 'failed')) {
            return keepTerminalFields(existing, item)
          }
          return item
        })
        return mergeMessages(prev, merged)
      })
    }
    noteBatchMessages(messages)
  }, [activeRef, dismissedBatchesRef, noteBatchMessages, setByPeer, setChatMessages])

  /**
   * 入站消息是否计未读：
   * - 同一条消息只处理一次，完成 / 恢复 / 扫描重播等状态更新不重复计数
   * - 本次运行开始前创建的历史消息不计（启动恢复、扫描把旧消息改失败等）
   * - 当前正停留在该会话时不计（进入会话即视为已读）
   */
  const shouldCountUnread = useCallback((message: ChatMessage) => {
    if (message.direction !== 'in') return false
    if (unreadSeenRef.current.has(message.id)) return false
    unreadSeenRef.current.add(message.id)
    if (message.ts < sessionStartedAt.current) return false
    return activeRef.current !== message.peerId
  }, [activeRef, sessionStartedAt, unreadSeenRef])

  const handleIncoming = useCallback(
    (message: ChatMessage) => {
      upsertMessage(message)
      if (!shouldCountUnread(message)) return
      setUnread((prev) => ({ ...prev, [message.peerId]: (prev[message.peerId] ?? 0) + 1 }))
    },
    [setUnread, shouldCountUnread, upsertMessage],
  )

  /** 批量入站/出站消息：一次 setState 合并整批，避免上万文件逐条触发重渲染 */
  const handleIncomingBatch = useCallback(
    (batch: ChatMessage[]) => {
      if (batch.length === 0) return
      upsertSnapshots(batch)
      const counts: Record<string, number> = {}
      for (const message of batch) {
        if (!shouldCountUnread(message)) continue
        counts[message.peerId] = (counts[message.peerId] ?? 0) + 1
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
    [setUnread, shouldCountUnread, upsertSnapshots],
  )

  const handleRemovedMany = useCallback((ids: string[]) => {
    if (ids.length === 0) return
    const removed = new Set(ids)
    setByPeer((prev) => {
      const next: typeof prev = {}
      let changed = false
      for (const [peerId, list] of Object.entries(prev)) {
        const filtered = list.filter((message) => !removed.has(message.id))
        if (filtered.length !== list.length) changed = true
        next[peerId] = filtered
      }
      return changed ? next : prev
    })
    setChatMessages((prev) => {
      const filtered = prev.filter((message) => !removed.has(message.id))
      return filtered.length === prev.length ? prev : filtered
    })
    removeMessagesFromBatches(removed)
    refreshFavorites()
  }, [refreshFavorites, removeMessagesFromBatches, setByPeer, setChatMessages])

  const handleRemoved = useCallback(
    (id: string) => handleRemovedMany([id]),
    [handleRemovedMany],
  )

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
      clearAllBatches()
      if (activeRef.current === peerId) {
        setChatMessages(messages)
        setHasMore(false)
        setLoadFailed(false)
      }
      refreshFavorites()
    },
    [
      activeRef,
      clearAllBatches,
      clearNotices,
      refreshFavorites,
      setByPeer,
      setChatMessages,
      setHasMore,
      setLoadFailed,
      setUnread,
    ],
  )

  return {
    upsertMessage,
    upsertSnapshot,
    upsertSnapshots,
    handleIncoming,
    handleIncomingBatch,
    handleRemoved,
    handleRemovedMany,
    handleCleared,
  }
}
