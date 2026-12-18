import { useCallback, useState, type MutableRefObject } from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import {
  createShadowPeer,
  loadShadowMessages,
  loadShadowPeers,
  removeShadowPeer,
  saveShadowMessages,
  saveShadowPeers,
} from '../../lib/shadowPeers'
import type { ChatMessage, ShadowPeer } from '../../types'

interface ShadowDevicesDeps {
  aliases: Record<string, string>
  /** 当前聊天对象引用 */
  activeRef: MutableRefObject<string | null>
  upsertMessage: (message: ChatMessage) => void
  closeChat: () => void
}

/** 影分身（本机虚拟设备）的增删改与消息写入 */
export function useShadowDevices({
  aliases,
  activeRef,
  upsertMessage,
  closeChat,
}: ShadowDevicesDeps) {
  const [shadowPeers, setShadowPeers] = useState<ShadowPeer[]>(loadShadowPeers)

  const shadowName = useCallback(
    (peerId: string) => {
      const list = shadowPeers
      const index = list.findIndex((peer) => peer.id === peerId)
      const item = index >= 0 ? list[index] : null
      return (
        aliases[peerId] ||
        item?.name ||
        (index >= 0 ? t('sidebar.shadowName', { n: index + 1 }) : t('status.unknownDevice'))
      )
    },
    [aliases, shadowPeers],
  )

  /** 影分身消息只写本地，直接置为已完成 */
  const appendShadowMessage = useCallback(
    (message: ChatMessage) => {
      saveShadowMessages(
        message.peerId,
        [...loadShadowMessages(message.peerId), message].slice(-500),
      )
      upsertMessage(message)
    },
    [upsertMessage],
  )

  const createShadowDevice = useCallback(() => {
    const next = createShadowPeer(shadowPeers)
    setShadowPeers(next)
    const created = next[next.length - 1]
    if (created) {
      const name = t('sidebar.shadowName', { n: next.length })
      void api.ensurePeerFolder(created.id, name).catch(() => {})
    }
  }, [shadowPeers])

  /** 同一分组（置顶/未置顶）内拖拽排序 */
  const reorderShadowDevice = useCallback((fromId: string, toId: string) => {
    if (fromId === toId) return
    setShadowPeers((prev) => {
      const from = prev.findIndex((item) => item.id === fromId)
      const to = prev.findIndex((item) => item.id === toId)
      if (from < 0 || to < 0) return prev
      if (Boolean(prev[from].pinned) !== Boolean(prev[to].pinned)) return prev
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      saveShadowPeers(next)
      return next
    })
  }, [])

  const toggleShadowPin = useCallback((peerId: string) => {
    setShadowPeers((prev) => {
      const next = prev.map((item) =>
        item.id === peerId ? { ...item, pinned: !item.pinned } : item,
      )
      saveShadowPeers(next)
      return next
    })
  }, [])

  const deleteShadowDevice = useCallback(
    (peerId: string, deleteFolder = false) => {
      if (shadowPeers.length <= 1) return
      if (activeRef.current === peerId) closeChat()
      setShadowPeers((prev) => removeShadowPeer(prev, peerId))
      if (deleteFolder) void api.deletePeerFolder(peerId, true, true, true).catch(() => {})
    },
    [activeRef, closeChat, shadowPeers.length],
  )

  return {
    shadowPeers,
    shadowName,
    appendShadowMessage,
    createShadowDevice,
    reorderShadowDevice,
    toggleShadowPin,
    deleteShadowDevice,
  }
}
