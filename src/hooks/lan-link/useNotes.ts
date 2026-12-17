import { useCallback, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { mergeMessage } from '../../lib/conversations'
import { DEFAULT_NOTE_COLOR } from '../../lib/noteColors'
import { isRichTextFileName } from '../../lib/richHtml'
import {
  isShadowPeer,
  loadShadowMessages,
  loadShadowPeers,
  saveShadowMessages,
} from '../../lib/shadowPeers'
import type { BatchFavorite, ChatMessage, Note } from '../../types'

interface NotesDeps {
  showToast: (text: string) => void
  chatMessages: ChatMessage[]
  byPeer: Record<string, ChatMessage[]>
  favoriteFiles: ChatMessage[]
  setFavoriteFiles: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void
  setBatchFavorites: (updater: (prev: BatchFavorite[]) => BatchFavorite[]) => void
  setFavoriteBatchIds: (updater: (prev: Set<string>) => Set<string>) => void
  refreshSummary: () => void
  upsertMessage: (message: ChatMessage) => void
  loadFavoriteFiles: () => Promise<void>
}

/** 便签与收藏：便签 CRUD、收藏切换及与消息便签的联动 */
export function useNotes({
  showToast,
  chatMessages,
  byPeer,
  favoriteFiles,
  setFavoriteFiles,
  setBatchFavorites,
  setFavoriteBatchIds,
  refreshSummary,
  upsertMessage,
  loadFavoriteFiles,
}: NotesDeps) {
  const [notes, setNotes] = useState<Note[]>([])

  /** 把已收藏的文本消息（含富文本）迁移为 source=message 的便签，保证升级后列表不丢 */
  const migrateFavoriteNotes = useCallback(
    async (favorites: ChatMessage[], existing: Note[]): Promise<Note[]> => {
      const covered = new Set(
        existing.map((note) => note.sourceMessageId).filter(Boolean) as string[],
      )
      let list = existing
      for (const message of favorites) {
        if (covered.has(message.id)) continue
        let content = message.kind === 'text' ? message.text ?? '' : ''
        if (!content.trim() && message.filePath && isRichTextFileName(message.fileName)) {
          try {
            const res = await fetch(convertFileSrc(message.filePath))
            if (res.ok) content = await res.text()
          } catch {
            /* 文件不可读时跳过 */
          }
        }
        if (!content.trim()) continue
        try {
          const note = await api.createNote({
            title: '',
            content,
            color: DEFAULT_NOTE_COLOR,
            source: 'message',
            sourceMessageId: message.id,
            sourceName: message.peerName,
          })
          if (note) {
            list = [...list, note]
            covered.add(message.id)
          }
        } catch {
          /* 单条迁移失败不影响其他便签 */
        }
      }
      return list
    },
    [],
  )

  /** 收藏消息时生成对应便签；富文本文件先读取 HTML 内容 */
  const ensureMessageNote = useCallback(async (message: ChatMessage) => {
    let content = message.kind === 'text' ? message.text ?? '' : ''
    if (!content.trim() && message.filePath && isRichTextFileName(message.fileName)) {
      try {
        const res = await fetch(convertFileSrc(message.filePath))
        if (res.ok) content = await res.text()
      } catch {
        /* 文件不可读时跳过 */
      }
    }
    if (!content.trim()) return
    try {
      const note = await api.createNote({
        title: '',
        content,
        color: DEFAULT_NOTE_COLOR,
        source: 'message',
        sourceMessageId: message.id,
        sourceName: message.peerName,
      })
      if (note) {
        setNotes((prev) => (prev.some((item) => item.id === note.id) ? prev : [...prev, note]))
      }
    } catch {
      /* 便签创建失败不影响收藏本身 */
    }
  }, [])

  /** 取消收藏时同步移除由该消息生成的便签 */
  const removeMessageNote = useCallback(async (messageId: string) => {
    try {
      await api.deleteNoteByMessage(messageId)
    } catch {
      /* 忽略 */
    }
    setNotes((prev) => prev.filter((note) => note.sourceMessageId !== messageId))
  }, [])

  /** 本机新增便签 */
  const createNote = useCallback(
    async (title: string, content: string, color: string) => {
      if (!content.trim()) return
      try {
        const note = await api.createNote({
          title: title.trim(),
          content,
          color: color || DEFAULT_NOTE_COLOR,
          source: 'manual',
        })
        if (note) setNotes((prev) => [...prev, note])
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  /** 编辑便签标题、正文与颜色 */
  const updateNote = useCallback(
    async (id: string, title: string, content: string, color: string) => {
      if (!content.trim()) return
      try {
        const note = await api.updateNote({ id, title: title.trim(), content, color })
        if (note) setNotes((prev) => prev.map((item) => (item.id === note.id ? note : item)))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  /** 删除便签；来源为消息时同时取消该消息收藏 */
  const deleteNote = useCallback(
    async (note: Note) => {
      try {
        await api.deleteNote(note.id)
        setNotes((prev) => prev.filter((item) => item.id !== note.id))
        const messageId = note.source === 'message' ? note.sourceMessageId : null
        if (!messageId) return
        const found =
          chatMessages.find((message) => message.id === messageId) ??
          Object.values(byPeer).flat().find((message) => message.id === messageId) ??
          favoriteFiles.find((message) => message.id === messageId) ??
          loadShadowPeers()
            .flatMap((peer) => loadShadowMessages(peer.id))
            .find((message) => message.id === messageId)
        if (found && isShadowPeer(found.peerId)) {
          saveShadowMessages(
            found.peerId,
            loadShadowMessages(found.peerId).map((message) =>
              message.id === messageId ? { ...message, favorited: false } : message,
            ),
          )
          upsertMessage({ ...found, favorited: false })
          setFavoriteFiles((prev) => prev.filter((message) => message.id !== messageId))
          return
        }
        const updated = await api.setMessageFavorite(messageId, false)
        if (updated) upsertMessage(updated)
        setFavoriteFiles((prev) => prev.filter((message) => message.id !== messageId))
      } catch (err) {
        showToast(String(err))
      }
    },
    [byPeer, chatMessages, favoriteFiles, showToast, upsertMessage],
  )

  const changeNoteColor = useCallback(async (id: string, color: string) => {
    setNotes((prev) => prev.map((note) => (note.id === id ? { ...note, color } : note)))
    try {
      await api.setNoteColor(id, color)
    } catch {
      /* 忽略 */
    }
  }, [])

  const reorderNotes = useCallback((ids: string[]) => {
    setNotes((prev) => {
      const map = new Map(prev.map((note) => [note.id, note]))
      return ids.map((id) => map.get(id)).filter((note): note is Note => Boolean(note))
    })
    void api.reorderNotes(ids).catch(() => {})
  }, [])

  /** 便签增删完成后再刷新首页计数，避免读到写入前的旧值 */
  const syncFavoriteNoteAndSummary = useCallback(
    async (id: string, favorited: boolean, message?: ChatMessage) => {
      if (favorited) {
        if (message) await ensureMessageNote(message)
      } else {
        await removeMessageNote(id)
      }
      refreshSummary()
    },
    [ensureMessageNote, refreshSummary, removeMessageNote],
  )

  const toggleFavorite = useCallback(
    async (id: string) => {
      const current =
        chatMessages.find((message) => message.id === id) ??
        Object.values(byPeer).flat().find((message) => message.id === id) ??
        // 收藏文件面板中的消息可能不在当前会话缓存里，需要从收藏列表兜底
        favoriteFiles.find((message) => message.id === id)
      const next = !current?.favorited
      if (current && isShadowPeer(current.peerId)) {
        const updated = { ...current, favorited: next }
        saveShadowMessages(
          current.peerId,
          loadShadowMessages(current.peerId).map((message) =>
            message.id === id ? updated : message,
          ),
        )
        upsertMessage(updated)
        setFavoriteFiles((prev) =>
          next ? mergeMessage(prev, updated) : prev.filter((message) => message.id !== id),
        )
        showToast(next ? t('status.favorited') : t('status.unfavorited'))
        void syncFavoriteNoteAndSummary(id, next, updated)
        return
      }
      try {
        const updated = await api.setMessageFavorite(id, next)
        if (updated) {
          upsertMessage(updated)
          setFavoriteFiles((prev) =>
            next ? mergeMessage(prev, updated) : prev.filter((message) => message.id !== id),
          )
        }
        showToast(next ? t('status.favorited') : t('status.unfavorited'))
        await loadFavoriteFiles()
        void syncFavoriteNoteAndSummary(id, next, updated ?? undefined)
      } catch (err) {
        showToast(String(err))
      }
    },
    [
      byPeer,
      chatMessages,
      favoriteFiles,
      loadFavoriteFiles,
      showToast,
      syncFavoriteNoteAndSummary,
      upsertMessage,
    ],
  )

  /** 收藏页文件夹整体取消收藏：影分身写本地存储，其余一次 IPC 完成 */
  const unfavoriteMany = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return
      const wanted = new Set(ids)
      const shadowPeers = new Set(
        favoriteFiles
          .filter((message) => wanted.has(message.id) && isShadowPeer(message.peerId))
          .map((message) => message.peerId),
      )
      if (shadowPeers.size > 0) {
        for (const peerId of shadowPeers) {
          saveShadowMessages(
            peerId,
            loadShadowMessages(peerId).map((message) =>
              wanted.has(message.id) ? { ...message, favorited: false } : message,
            ),
          )
        }
        for (const message of favoriteFiles) {
          if (wanted.has(message.id) && isShadowPeer(message.peerId)) {
            upsertMessage({ ...message, favorited: false })
          }
        }
      }
      const normal = ids.filter((id) => {
        const message = favoriteFiles.find((item) => item.id === id)
        return !message || !isShadowPeer(message.peerId)
      })
      if (normal.length > 0) {
        try {
          const updated = await api.setMessagesFavorite(normal, false)
          for (const message of updated) upsertMessage(message)
        } catch (err) {
          showToast(String(err))
          return
        }
      }
      setFavoriteFiles((prev) => prev.filter((message) => !wanted.has(message.id)))
      await loadFavoriteFiles()
      showToast(t('status.unfavorited'))
    },
    [favoriteFiles, loadFavoriteFiles, setFavoriteFiles, showToast, upsertMessage],
  )

  /** 整批收藏 / 取消收藏：一次 IPC 只写一条批次记录 */
  const toggleBatchFavorite = useCallback(
    async (batchId: string, favorited: boolean) => {
      if (!batchId) return
      try {
        const record = await api.setBatchFavorite(batchId, favorited)
        setFavoriteBatchIds((prev) => {
          const next = new Set(prev)
          if (favorited) next.add(batchId)
          else next.delete(batchId)
          return next
        })
        setBatchFavorites((prev) =>
          record
            ? [record, ...prev.filter((item) => item.batchId !== batchId)]
            : prev.filter((item) => item.batchId !== batchId),
        )
        refreshSummary()
        showToast(favorited ? t('status.favorited') : t('status.unfavorited'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [refreshSummary, setBatchFavorites, setFavoriteBatchIds, showToast],
  )

  /** 批量取消批次收藏：收藏页一键清空走一次 IPC */
  const unfavoriteBatches = useCallback(
    async (batchIds: string[]) => {
      if (batchIds.length === 0) return
      try {
        await api.removeBatchFavorites(batchIds)
        const removed = new Set(batchIds)
        setFavoriteBatchIds((prev) => {
          const next = new Set(prev)
          for (const batchId of batchIds) next.delete(batchId)
          return next
        })
        setBatchFavorites((prev) => prev.filter((item) => !removed.has(item.batchId)))
        refreshSummary()
        showToast(t('status.unfavorited'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [refreshSummary, setBatchFavorites, setFavoriteBatchIds, showToast],
  )

  /** 无真实批次号的聚合组：一次批量 IPC 完成整组收藏 */
  const toggleFilesFavorite = useCallback(
    async (ids: string[], favorited: boolean) => {
      if (ids.length === 0) return
      const wanted = new Set(ids)
      const find = (id: string) =>
        chatMessages.find((message) => message.id === id) ??
        Object.values(byPeer).flat().find((message) => message.id === id) ??
        favoriteFiles.find((message) => message.id === id)
      const shadowPeers = new Set<string>()
      for (const id of ids) {
        const message = find(id)
        if (message && isShadowPeer(message.peerId)) shadowPeers.add(message.peerId)
      }
      if (shadowPeers.size > 0) {
        for (const peerId of shadowPeers) {
          saveShadowMessages(
            peerId,
            loadShadowMessages(peerId).map((message) =>
              wanted.has(message.id) ? { ...message, favorited } : message,
            ),
          )
          for (const message of loadShadowMessages(peerId)) {
            if (wanted.has(message.id)) upsertMessage(message)
          }
        }
      }
      const normal = ids.filter((id) => {
        const message = find(id)
        return !message || !isShadowPeer(message.peerId)
      })
      try {
        if (normal.length > 0) {
          const updated = await api.setMessagesFavorite(normal, favorited)
          for (const message of updated) upsertMessage(message)
        }
        await loadFavoriteFiles()
        refreshSummary()
        showToast(favorited ? t('status.favorited') : t('status.unfavorited'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [
      byPeer,
      chatMessages,
      favoriteFiles,
      loadFavoriteFiles,
      refreshSummary,
      showToast,
      upsertMessage,
    ],
  )

  return {
    notes,
    setNotes,
    migrateFavoriteNotes,
    createNote,
    updateNote,
    deleteNote,
    changeNoteColor,
    reorderNotes,
    toggleFavorite,
    toggleBatchFavorite,
    unfavoriteBatches,
    toggleFilesFavorite,
    unfavoriteMany,
  }
}
