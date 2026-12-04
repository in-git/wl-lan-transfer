import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'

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
  const [prefillDownloadDir, setPrefillDownloadDir] = useState('')
  const [configReady, setConfigReady] = useState(false)
  const [starting, setStarting] = useState(false)

  const activeRef = useRef<string | null>(null)
  const autoStarted = useRef(false)
  const startingRef = useRef(false)
  const { toast, showToast } = useToast()

  useEffect(() => {
    activeRef.current = activePeerId
  }, [activePeerId])

  const upsertMessage = useCallback((message: ChatMessage) => {
    setByPeer((prev) => ({
      ...prev,
      [message.peerId]: mergeMessage(prev[message.peerId], message),
    }))
  }, [])

  const sendFilesTo = useCallback(
    async (peerId: string, paths: string[]) => {
      try {
        const checks = await Promise.all(
          paths.map(async (path) => [path, await api.fileExists(path).catch(() => false)] as const),
        )
        const valid = checks.filter(([, exists]) => exists).map(([path]) => path)
        if (valid.length < paths.length) showToast('文件已经失效')
        if (valid.length === 0) return
        const messages = await api.sendFiles(peerId, valid)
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
  }, [])

  const handleCleared = useCallback((peerId: string) => {
    setByPeer((prev) => (prev[peerId]?.length ? { ...prev, [peerId]: [] } : prev))
    setUnread((prev) => (prev[peerId] ? { ...prev, [peerId]: 0 } : prev))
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
    onRemoved: handleRemoved,
    onCleared: handleCleared,
    onTransfer: handleTransfer,
    onNotice: showToast,
    onDrop: handleDrop,
  })

  const start = useCallback(
    async (nickname: string, downloadDir?: string) => {
      if (startingRef.current) return
      startingRef.current = true
      setStarting(true)
      try {
        const info = await api.startApp(nickname, downloadDir)
        const [peerList, history] = await Promise.all([api.getPeers(), api.getHistory()])
        setSelf(info)
        setPeers(peerList)
        setByPeer(groupHistory(history))
      } catch (err) {
        showToast(String(err))
      } finally {
        startingRef.current = false
        setStarting(false)
      }
    },
    [showToast],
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
  }, [start])

  const openChat = useCallback((peerId: string) => {
    setActivePeerId(peerId)
    setUnread((prev) => (prev[peerId] ? { ...prev, [peerId]: 0 } : prev))
  }, [])

  const closeChat = useCallback(() => {
    activeRef.current = null
    setActivePeerId(null)
  }, [])

  const refreshPeers = useCallback(async () => {
    try {
      setPeers(await api.getPeers())
      showToast('已重新扫描设备')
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
        if (message.kind === 'file') showToast('超长文本已转为文件发送')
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
      void api.fileExists(path)
        .then((exists) => {
          if (!exists) {
            showToast('文件已经失效')
            return
          }
          return api.openPath(path).catch(() => showToast('文件已经失效'))
        })
        .catch(() => showToast('文件已经失效'))
    },
    [showToast],
  )

  const revealFile = useCallback(
    (path: string) => {
      void api.fileExists(path)
        .then((exists) => {
          if (!exists) {
            showToast('文件已经失效')
            return
          }
          return api.revealInFolder(path).catch(() => showToast('文件已经失效'))
        })
        .catch(() => showToast('文件已经失效'))
    },
    [showToast],
  )

  const openDownloadDir = useCallback(() => {
    if (!self) return
    api.openPath(self.downloadDir).catch(() => showToast('接收目录不存在'))
  }, [self, showToast])

  const setDownloadDir = useCallback(
    async (path: string) => {
      const info = await api.setDownloadDir(path)
      setSelf(info)
      showToast('接收文件保存位置已更新')
    },
    [showToast],
  )

  const setNickname = useCallback(
    async (nickname: string) => {
      const info = await api.setNickname(nickname)
      setSelf(info)
      showToast('昵称已更新')
    },
    [showToast],
  )

  const resetApp = useCallback(async () => {
    try {
      await api.resetApp()
    } catch (err) {
      showToast(String(err))
    }
  }, [showToast])

  const deleteMessage = useCallback(
    async (id: string, peerId: string, recall: boolean) => {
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
    async (peerId: string) => {
      try {
        await api.clearMessages(peerId)
        handleCleared(peerId)
        showToast('已清空当前会话记录')
      } catch (err) {
        showToast(String(err))
      }
    },
    [handleCleared, showToast],
  )

  const deleteOfflineConversation = useCallback(
    async (peerId: string) => {
      try {
        await api.clearMessages(peerId)
        handleCleared(peerId)
        if (activeRef.current === peerId) closeChat()
        showToast('已删除离线会话')
      } catch (err) {
        showToast(String(err))
      }
    },
    [closeChat, handleCleared, showToast],
  )

  const downloadFile = useCallback(
    async (path: string) => {
      try {
        if (!(await api.fileExists(path))) {
          showToast('文件已经失效')
          return
        }
        const saved = await api.downloadFile(path)
        showToast(`已保存到接收目录：${saved.split(/[\\/]/).pop()}`)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const saveAs = useCallback(
    async (path: string, fileName?: string) => {
      try {
        if (!(await api.fileExists(path))) {
          showToast('文件已经失效')
          return
        }
        const name = fileName?.split(/[\\/]/).pop() || 'image.png'
        const ext = name.includes('.') ? name.split('.').pop() : ''
        const target = await save({
          title: '另存为',
          defaultPath: name,
          filters: ext ? [{ name: '图片文件', extensions: [ext] }] : [],
        })
        if (!target) return
        await api.saveFileAs(path, target)
        showToast('已保存到指定位置')
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const startNativeDrag = useCallback(
    async (path: string, shiftKey: boolean) => {
      if (shiftKey) return
      try {
        await api.startNativeDrag(path)
      } catch (err) {
        showToast(`原生拖拽失败：${String(err)}`)
      }
    },
    [showToast],
  )

  const copyImage = useCallback(
    async (path: string) => {
      try {
        const response = await fetch(convertFileSrc(path))
        const blob = await response.blob()
        const bitmap = await createImageBitmap(blob)
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('无法创建画布')
        context.drawImage(bitmap, 0, 0)
        bitmap.close()
        const pngBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((result) => {
            if (result) resolve(result)
            else reject(new Error('图片转换失败'))
          }, 'image/png')
        })
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
        showToast('图片已复制到剪贴板')
      } catch (err) {
        showToast(`复制图片失败：${String(err)}`)
      }
    },
    [showToast],
  )

  const cancelReceive = useCallback(
    async (id: string, peerId: string) => {
      try {
        await api.cancelReceive(id, peerId)
        handleRemoved(id)
        handleRemoved(`${id}-notice`)
        showToast('已取消接收')
      } catch (err) {
        showToast(String(err))
      }
    },
    [handleRemoved, showToast],
  )

  const setSendPaused = useCallback(
    async (id: string, paused: boolean) => {
      try {
        await api.setSendPaused(id, paused)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const openUrl = useCallback((url: string) => {
    api.openUrl(url).catch(() => window.open(url, '_blank', 'noopener,noreferrer'))
  }, [])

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
    closeChat,
    refreshPeers,
    sendText,
    sendFilesTo,
    pickFiles,
    openFile,
    revealFile,
    openDownloadDir,
    setDownloadDir,
    setNickname,
    resetApp,
    deleteMessage,
    clearMessages,
    deleteOfflineConversation,
    downloadFile,
    saveAs,
    copyImage,
    startNativeDrag,
    cancelReceive,
    setSendPaused,
    openUrl,
    prefillDownloadDir,
    configReady,
  }
}
