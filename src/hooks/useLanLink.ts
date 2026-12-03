import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { open } from '@tauri-apps/plugin-dialog'

import { api } from '../lib/api'
import {
  buildOfflineConversations,
  groupHistory,
  mergeMessage,
  resolveActivePeer,
} from '../lib/conversations'
import type { ChatMessage, Peer, SelfInfo, TransferEvent } from '../types'
import { useLanEvents } from './useLanEvents'
import { useToast } from './useToast'

/** 管理 LanLink 的会话状态、后端事件与发送操作 */
export function useLanLink() {
  const [self, setSelf] = useState<SelfInfo | null>(null)
  const [peers, setPeers] = useState<Peer[]>([])
  const [byPeer, setByPeer] = useState<Record<string, ChatMessage[]>>({})
  const [activePeerId, setActivePeerId] = useState<string | null>(null)
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [prefill, setPrefill] = useState('')
  const [starting, setStarting] = useState(false)

  const activeRef = useRef<string | null>(null)
  const { toast, showToast } = useToast()

  useEffect(() => {
    activeRef.current = activePeerId
  }, [activePeerId])

  useEffect(() => {
    api
      .getConfig()
      .then((config) => setPrefill(config.nickname || ''))
      .catch(() => {})
  }, [])

  const upsertMessage = useCallback((message: ChatMessage) => {
    setByPeer((prev) => ({
      ...prev,
      [message.peerId]: mergeMessage(prev[message.peerId], message),
    }))
  }, [])

  const sendFilesTo = useCallback(
    async (peerId: string, paths: string[]) => {
      try {
        const messages = await api.sendFiles(peerId, paths)
        messages.forEach(upsertMessage)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage],
  )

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

  const handleTransfer = useCallback((transfer: TransferEvent) => {
    setByPeer((prev) => {
      const list = prev[transfer.peerId]
      if (!list) return prev
      let changed = false
      const next = list.map((item) => {
        if (item.id !== transfer.id) return item
        changed = true
        return {
          ...item,
          transferred: transfer.transferred,
          fileSize: item.fileSize ?? transfer.size,
          status: transfer.status === 'failed' ? 'failed' : item.status,
        }
      })
      return changed ? { ...prev, [transfer.peerId]: next } : prev
    })
  }, [])

  const handleDrop = useCallback(
    (paths: string[]) => {
      const peerId = activeRef.current
      if (!peerId) {
        showToast('请先双击左侧设备打开聊天窗口')
        return
      }
      void sendFilesTo(peerId, paths)
    },
    [sendFilesTo, showToast],
  )

  const dragging = useLanEvents({
    onPeers: setPeers,
    onMessage: handleIncoming,
    onTransfer: handleTransfer,
    onNotice: showToast,
    onDrop: handleDrop,
  })

  const start = useCallback(
    async (nickname: string) => {
      setStarting(true)
      try {
        const info = await api.startApp(nickname)
        const [peerList, history] = await Promise.all([api.getPeers(), api.getHistory()])
        setSelf(info)
        setPeers(peerList)
        setByPeer(groupHistory(history))
      } catch (err) {
        showToast(String(err))
      } finally {
        setStarting(false)
      }
    },
    [showToast],
  )

  const openChat = useCallback((peerId: string) => {
    setActivePeerId(peerId)
    setUnread((prev) => (prev[peerId] ? { ...prev, [peerId]: 0 } : prev))
  }, [])

  const refreshPeers = useCallback(async () => {
    try {
      setPeers(await api.getPeers())
    } catch (err) {
      showToast(String(err))
    }
  }, [showToast])

  const sendText = useCallback(
    async (text: string) => {
      const peerId = activeRef.current
      if (!peerId) return
      try {
        const message = await api.sendText(peerId, text)
        upsertMessage(message)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage],
  )

  const pickFiles = useCallback(async () => {
    const peerId = activeRef.current
    if (!peerId) return
    try {
      const selected = await open({
        multiple: true,
        title: '选择要发送的文件',
      })
      if (!selected) return
      const paths = Array.isArray(selected) ? selected : [selected]
      if (paths.length > 0) await sendFilesTo(peerId, paths)
    } catch (err) {
      showToast(String(err))
    }
  }, [sendFilesTo, showToast])

  const openFile = useCallback(
    (path: string) => {
      api.openPath(path).catch(() => showToast('文件不存在或已被移动'))
    },
    [showToast],
  )

  const revealFile = useCallback(
    (path: string) => {
      api.revealInFolder(path).catch(() => showToast('文件不存在或已被移动'))
    },
    [showToast],
  )

  const openDownloadDir = useCallback(() => {
    if (!self) return
    api.openPath(self.downloadDir).catch(() => showToast('接收目录不存在'))
  }, [self, showToast])

  const offline = useMemo(() => buildOfflineConversations(peers, byPeer), [peers, byPeer])

  const activePeer = useMemo(
    () => resolveActivePeer(activePeerId, peers, byPeer),
    [activePeerId, peers, byPeer],
  )

  return {
    self,
    peers,
    byPeer,
    activePeerId,
    unread,
    prefill,
    starting,
    dragging,
    toast,
    offline,
    activePeer,
    start,
    openChat,
    refreshPeers,
    sendText,
    pickFiles,
    openFile,
    revealFile,
    openDownloadDir,
  }
}
