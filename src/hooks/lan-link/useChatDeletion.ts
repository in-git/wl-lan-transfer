import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { requestDeleteConfirm } from '../../lib/deleteConfirm'
import {
  isShadowPeer,
  loadShadowMessages,
  saveShadowMessages,
} from '../../lib/shadowPeers'
import type {
  BatchSummary,
  ChatMessage,
  ClearFolders,
  MessagesClearedEvent,
} from '../../types'
import { hasIncomingFile, saveDismissedBatches } from './chatMessageHelpers'

interface ChatDeletionDeps {
  showToast: (text: string) => void
  refreshSummary: () => void
  activeRef: MutableRefObject<string | null>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  chatMessagesRef: MutableRefObject<ChatMessage[]>
  setChatMessages: Dispatch<SetStateAction<ChatMessage[]>>
  batchFilesRef: MutableRefObject<Record<string, BatchSummary>>
  batchMessagesRef: MutableRefObject<Map<string, Map<string, ChatMessage>>>
  batchOrderCacheRef: MutableRefObject<Map<string, string[]>>
  dismissedBatchesRef: MutableRefObject<Set<string>>
  setBatchFiles: Dispatch<SetStateAction<Record<string, BatchSummary>>>
  handleRemoved: (id: string) => void
  handleRemovedMany: (ids: string[]) => void
  handleBatchRemoved: (batchId: string) => void
  upsertSnapshots: (messages: ChatMessage[]) => void
  handleCleared: (event: MessagesClearedEvent) => void
  closeChat: () => void
}

/** 消息/批次/会话删除与清空操作 */
export function useChatDeletion({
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
}: ChatDeletionDeps) {
  /** 正在删除 / 撤回的消息与批次：卡片据此显示全卡 loading */
  const [deletingIds, setDeletingIds] = useState<Set<string>>(() => new Set())
  const [deletingBatchIds, setDeletingBatchIds] = useState<Set<string>>(() => new Set())

  const markDeleting = useCallback((ids: string[], deleting: boolean) => {
    if (ids.length === 0) return
    setDeletingIds((prev) => {
      const next = new Set(prev)
      for (const id of ids) {
        if (deleting) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }, [])

  const markBatchDeleting = useCallback((batchId: string, deleting: boolean) => {
    setDeletingBatchIds((prev) => {
      const next = new Set(prev)
      if (deleting) next.add(batchId)
      else next.delete(batchId)
      return next
    })
  }, [])

  /** 接收端删除文件前统一确认；recall（发送端撤回）与无接收文件时直接放行 */
  const confirmIncomingDelete = useCallback(
    async (
      messages: ChatMessage[],
      recall: boolean,
    ): Promise<{ proceed: boolean; deleteFile: boolean }> => {
      if (recall || !hasIncomingFile(messages)) return { proceed: true, deleteFile: false }
      const result = await requestDeleteConfirm(t('ui.confirmDelete'), { showDeleteFile: true })
      return { proceed: result.confirmed, deleteFile: result.deleteFile }
    },
    [],
  )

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
      const target =
        (byPeerRef.current[peerId] ?? []).find((message) => message.id === id) ??
        chatMessagesRef.current.find((message) => message.id === id)
      const decision = await confirmIncomingDelete(target ? [target] : [], recall)
      if (!decision.proceed) return
      markDeleting([id], true)
      try {
        await api.deleteMessage(id, peerId, recall, decision.deleteFile)
        // 事件可能晚于命令返回，这里兜底清理卡片，保证操作完成后卡片立即消失
        handleRemoved(id)
        // 回收站计数随之变化，只刷新标量摘要
        void refreshSummary()
      } catch (err) {
        showToast(String(err))
      } finally {
        markDeleting([id], false)
      }
    },
    [confirmIncomingDelete, handleRemoved, markDeleting, refreshSummary, showToast],
  )

  const deleteMessages = useCallback(
    async (ids: string[], peerId: string, recall: boolean) => {
      if (ids.length === 0) return
      if (isShadowPeer(peerId)) {
        const removed = new Set(ids)
        saveShadowMessages(
          peerId,
          loadShadowMessages(peerId).filter((message) => !removed.has(message.id)),
        )
        handleRemovedMany(ids)
        return
      }
      const idSet = new Set(ids)
      const removed = [...(byPeerRef.current[peerId] ?? []), ...chatMessagesRef.current].filter(
        (message) => idSet.has(message.id),
      )
      const decision = await confirmIncomingDelete(removed, recall)
      if (!decision.proceed) return
      markDeleting(ids, true)
      try {
        await api.deleteMessages(ids, peerId, recall, decision.deleteFile)
        // 事件可能晚于命令返回，这里兜底清理卡片
        handleRemovedMany(ids)
        void refreshSummary()
      } catch (err) {
        showToast(String(err))
      } finally {
        markDeleting(ids, false)
      }
    },
    [confirmIncomingDelete, handleRemovedMany, markDeleting, refreshSummary, showToast],
  )

  /**
   * 立即从界面移除整批文件（删除 / 取消）：先更新 UI，后端随后处理。
   * 返回撤销函数：后端拒绝时恢复现场，避免界面与真实历史不一致。
   */
  const dismissBatch = useCallback(
    (batchId: string, peerId: string) => {
      if (!batchId) return () => {}
      const removed = new Map<string, ChatMessage>()
      for (const [id, message] of batchMessagesRef.current.get(batchId) ?? []) {
        removed.set(id, message)
      }
      for (const message of byPeerRef.current[peerId] ?? []) {
        if (message.batchId === batchId) removed.set(message.id, message)
      }
      const summary = batchFilesRef.current[batchId]
      for (const file of summary?.previewFiles ?? []) removed.set(file.id, file)
      dismissedBatchesRef.current.add(batchId)
      saveDismissedBatches(dismissedBatchesRef.current)
      if (removed.size > 0) handleRemovedMany(Array.from(removed.keys()))
      handleBatchRemoved(batchId)
      // 分页加载但不在 byPeer / 摘要里的同批消息也一并移除
      setChatMessages((prev) => {
        const filtered = prev.filter((message) => message.batchId !== batchId)
        return filtered.length === prev.length ? prev : filtered
      })
      return () => {
        dismissedBatchesRef.current.delete(batchId)
        saveDismissedBatches(dismissedBatchesRef.current)
        if (summary) {
          setBatchFiles((prev) => ({ ...prev, [batchId]: summary }))
          const map = new Map<string, ChatMessage>()
          for (const file of summary.previewFiles) map.set(file.id, file)
          batchMessagesRef.current.set(batchId, map)
          batchOrderCacheRef.current.delete(batchId)
        }
        if (removed.size > 0) upsertSnapshots(Array.from(removed.values()))
      }
    },
    [
      batchFilesRef,
      batchMessagesRef,
      batchOrderCacheRef,
      dismissedBatchesRef,
      handleBatchRemoved,
      handleRemovedMany,
      setBatchFiles,
      setChatMessages,
      upsertSnapshots,
    ],
  )

  const deleteBatch = useCallback(
    async (batchId: string, peerId: string, recall: boolean) => {
      if (!batchId) return
      if (isShadowPeer(peerId)) {
        const current = loadShadowMessages(peerId)
        const removed = current.filter((message) => message.batchId === batchId)
        if (removed.length === 0) return
        saveShadowMessages(
          peerId,
          current.filter((message) => message.batchId !== batchId),
        )
        handleRemovedMany(removed.map((message) => message.id))
        handleBatchRemoved(batchId)
        return
      }
      const batchMessages = Array.from(batchMessagesRef.current.get(batchId)?.values() ?? [])
        .concat((byPeerRef.current[peerId] ?? []).filter((message) => message.batchId === batchId))
        .concat(chatMessagesRef.current.filter((message) => message.batchId === batchId))
      const decision = await confirmIncomingDelete(batchMessages, recall)
      if (!decision.proceed) return
      markBatchDeleting(batchId, true)
      try {
        await api.deleteBatch(batchId, recall, decision.deleteFile)
        // 事件可能晚于命令返回，这里兜底移除整批卡片
        dismissBatch(batchId, peerId)
        void refreshSummary()
      } catch (err) {
        showToast(String(err))
      } finally {
        markBatchDeleting(batchId, false)
      }
    },
    [
      batchMessagesRef,
      byPeerRef,
      chatMessagesRef,
      confirmIncomingDelete,
      dismissBatch,
      handleBatchRemoved,
      handleRemovedMany,
      markBatchDeleting,
      refreshSummary,
      showToast,
    ],
  )

  const clearMessages = useCallback(
    async (peerId: string, folders?: ClearFolders) => {
      if (isShadowPeer(peerId)) {
        saveShadowMessages(peerId, [])
        handleCleared({ peerId, messages: [] })
        showToast(t('status.chatCleared'))
        return
      }
      try {
        // 清记录逻辑不变：保留收藏、删除的记录进回收站；勾选项只决定额外清哪些文件夹
        const remaining = await api.clearMessages(peerId, true, true)
        if (folders?.received || folders?.shared || folders?.cache) {
          await api.deletePeerFolder(
            peerId,
            folders?.received ?? false,
            folders?.shared ?? false,
            folders?.cache ?? false,
          )
        }
        handleCleared({ peerId, messages: remaining })
        void refreshSummary()
        showToast(t('status.chatCleared'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [handleCleared, refreshSummary, showToast],
  )

  const deleteOfflineConversation = useCallback(
    async (peerId: string, deleteFolder = false) => {
      try {
        const remaining = await api.clearMessages(peerId, false, true)
        if (deleteFolder) await api.deletePeerFolder(peerId, true, true, true)
        handleCleared({ peerId, messages: remaining })
        void refreshSummary()
        if (activeRef.current === peerId) closeChat()
        showToast(t('status.offlineChatDeleted'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [activeRef, closeChat, handleCleared, refreshSummary, showToast],
  )

  return {
    deletingIds,
    deletingBatchIds,
    deleteMessage,
    deleteMessages,
    dismissBatch,
    deleteBatch,
    clearMessages,
    deleteOfflineConversation,
  }
}
