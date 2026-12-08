import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import { PhysicalPosition } from '@tauri-apps/api/dpi'
import { getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window'
import { open, save } from '@tauri-apps/plugin-dialog'

import { t } from '../i18n'
import { api } from '../lib/api'
import { isAccessAlertEnabled } from '../lib/accessAlert'
import { loadDeviceAliases, saveDeviceAliases } from '../lib/deviceAliases'
import { randomNoteColor } from '../lib/noteColors'
import { isRichTextFileName } from '../lib/richHtml'
import { isExecutableFile } from '../lib/format'
import {
  createShadowPeer,
  isShadowPeer,
  loadShadowMessages,
  loadShadowPeers,
  removeShadowPeer,
  saveShadowMessages,
  saveShadowPeers,
  shadowMessage,
} from '../lib/shadowPeers'
import { playIncomingSound } from '../lib/sound'
import {
  buildOfflineConversations,
  groupHistory,
  mergeMessage,
  resolveActivePeer,
} from '../lib/conversations'
import type {
  ChatMessage,
  DropRequest,
  FileSendConfirm,
  MessagesClearedEvent,
  Note,
  Peer,
  RemoteAccessIncomingRequest,
  RemoteAccessSessionState,
  RemoteAccessStateEvent,
  RemoteDownloadEvent,
  RemoteSelectionItem,
  RemoteSharedAccessState,
  SelfInfo,
  ShadowPeer,
  SharedActivityEntry,
  SharedDownloadEvent,
  SystemNotice,
  TransferEvent,
  TrustIncomingRequest,
  TrustPairingState,
  TrustRevokedEvent,
  TrustResultEvent,
  TrustedPeer,
} from '../types'
import { useLanEvents } from './useLanEvents'
import { useToast } from './useToast'

const PAGE_SIZE = 30
/** 距窗口底部小于该距离视为输入框（composer）拖放区域 */
const COMPOSER_DROP_ZONE = 280
/** 远程访问申请等待对方授权的时限 */
const ACCESS_REQUEST_TIMEOUT = 30_000

/** 将拖拽的屏幕坐标换算为窗口坐标，返回悬停的界面元素 */
function elementAt(screenX: number, screenY: number): Element | null {
  const dpr = window.devicePixelRatio || 1
  return document.elementFromPoint(
    screenX / dpr - window.screenX,
    screenY / dpr - window.screenY,
  )
}

/** 返回拖拽悬停的可接收设备 */
function dropPeerAt(element: Element | null): string | null {
  const row = element?.closest<HTMLElement>('[data-drop-peer-id]')
  return row?.dataset.dropPeerId ?? null
}

/** 管理 LanLink 的会话状态、后端事件与发送操作 */
export function useLanLink() {
  const [self, setSelf] = useState<SelfInfo | null>(null)
  const [peers, setPeers] = useState<Peer[]>([])
  const [byPeer, setByPeer] = useState<Record<string, ChatMessage[]>>({})
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [favoriteFiles, setFavoriteFiles] = useState<ChatMessage[]>([])
  /** 收藏便签：独立表，聊天消息收藏作为来源之一 */
  const [notes, setNotes] = useState<Note[]>([])
  const [trustedPeers, setTrustedPeers] = useState<TrustedPeer[]>([])
  const [aliases, setAliases] = useState<Record<string, string>>(loadDeviceAliases)
  /** 影分身：虚拟设备，数据仅保存在本机 */
  const [shadowPeers, setShadowPeers] = useState<ShadowPeer[]>(loadShadowPeers)
  const [fileSendConfirm, setFileSendConfirm] = useState<FileSendConfirm | null>(null)
  /** 打开可执行文件前的安全确认 */
  const [executableOpen, setExecutableOpen] = useState<{ path: string; name: string } | null>(null)
  const executableRef = useRef<{ path: string; name: string } | null>(null)
  const [trustPairing, setTrustPairing] = useState<TrustPairingState | null>(null)
  const [trustIncoming, setTrustIncoming] = useState<TrustIncomingRequest | null>(null)
  const [accessIncoming, setAccessIncoming] = useState<RemoteAccessIncomingRequest | null>(null)
  const [remoteAccess, setRemoteAccess] = useState<Record<string, RemoteAccessSessionState>>({})
  /** 远程访问被拒绝/撤销/超时时通知界面返回聊天 */
  const [remoteClosed, setRemoteClosed] = useState<{ peerId: string; status: string } | null>(null)
  /** 远程共享请求/授权/结束等系统提示，按设备归集后居中展示在聊天流中 */
  const [systemNotices, setSystemNotices] = useState<Record<string, SystemNotice[]>>({})
  const [sharedAccess, setSharedAccess] = useState<
    Record<string, { peerName: string; roots: string[] }>
  >({})
  const [remoteDownloads, setRemoteDownloads] = useState<Record<string, RemoteDownloadEvent>>({})
  const [sharedDownloads, setSharedDownloads] = useState<Record<string, SharedDownloadEvent>>({})
  const [sharedActivity, setSharedActivity] = useState<SharedActivityEntry[]>([])
  const [activePeerId, setActivePeerId] = useState<string | null>(null)
  const [unread, setUnread] = useState<Record<string, number>>({})
  const [prefill, setPrefill] = useState('')
  const [prefillDownloadDir, setPrefillDownloadDir] = useState('')
  const [configReady, setConfigReady] = useState(false)
  const [starting, setStarting] = useState(false)
  const [dropRequest, setDropRequest] = useState<DropRequest | null>(null)
  const [dragOverComposer, setDragOverComposer] = useState(false)
  /** 外部/原生拖拽悬停的设备，用于侧边栏高亮 */
  const [dragOverPeerId, setDragOverPeerId] = useState<string | null>(null)
  /** 外部/原生拖拽悬停的设备分区，用于自动展开折叠列表 */
  const [dragOverSection, setDragOverSection] = useState<string | null>(null)
  /** 外部/原生拖拽是否仍停留在侧边栏内 */
  const [dragOverSidebar, setDragOverSidebar] = useState(false)

  const activeRef = useRef<string | null>(null)
  /** 供稳定回调读取最新设备/信任数据，避免频繁重建事件订阅 */
  const peersRef = useRef<Peer[]>([])
  const byPeerRef = useRef<Record<string, ChatMessage[]>>({})
  const remoteAccessRef = useRef<Record<string, RemoteAccessSessionState>>({})
  const trustedRef = useRef<TrustedPeer[]>([])
  const sharedDownloadsRef = useRef<Record<string, SharedDownloadEvent>>({})
  const lastSharedToastRef = useRef(0)
  const pagePeerRef = useRef<string | null>(null)
  const loadingPageRef = useRef(false)
  const autoStarted = useRef(false)
  const startingRef = useRef(false)
  const dropRequestIdRef = useRef(0)
  /** 当前是否为应用内发起的原生拖拽，避免在消息区松手时误发送 */
  const selfDragRef = useRef(false)
  /** 拖拽悬停的可接收设备，供松手时确定发送目标 */
  const dragOverPeerRef = useRef<string | null>(null)
  /** 陌生设备发文件确认弹窗的回调 */
  const fileConfirmResolveRef = useRef<((approved: boolean) => void) | null>(null)
  /** 绝对信任配对超时定时器 */
  const trustTimeoutRef = useRef(0)
  /** 远程访问申请超时定时器，按设备 ID */
  const accessTimersRef = useRef<Record<string, number>>({})
  const { toast, showToast } = useToast()

  useEffect(() => {
    activeRef.current = activePeerId
  }, [activePeerId])

  useEffect(() => {
    peersRef.current = peers
  }, [peers])

  useEffect(() => {
    byPeerRef.current = byPeer
  }, [byPeer])

  useEffect(() => {
    remoteAccessRef.current = remoteAccess
  }, [remoteAccess])

  useEffect(() => {
    trustedRef.current = trustedPeers
  }, [trustedPeers])

  useEffect(() => {
    if (accessIncoming) return
    void getCurrentWindow().setAlwaysOnTop(false).catch(() => {})
  }, [accessIncoming])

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

  /** 向聊天流追加一条居中的共享流程提示 */
  const pushSystemNotice = useCallback((peerId: string, text: string) => {
    const notice: SystemNotice = {
      id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text,
      ts: Date.now(),
    }
    setSystemNotices((prev) => ({
      ...prev,
      [peerId]: [...(prev[peerId] ?? []), notice].slice(-50),
    }))
  }, [])

  const trustLevelOf = useCallback(
    (peerId: string) => trustedRef.current.find((peer) => peer.id === peerId)?.level ?? 0,
    [],
  )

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
    setShadowPeers((prev) => createShadowPeer(prev))
  }, [])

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
    (peerId: string) => {
      if (shadowPeers.length <= 1) return
      if (activeRef.current === peerId) {
        activeRef.current = null
        pagePeerRef.current = null
        setActivePeerId(null)
        setChatMessages([])
        setHasMore(false)
        setDropRequest(null)
      }
      setShadowPeers((prev) => removeShadowPeer(prev, peerId))
    },
    [shadowPeers.length],
  )

  const requestFileSendConfirm = useCallback(
    (peerId: string, peerName: string, paths: string[]) =>
      new Promise<boolean>((resolve) => {
        fileConfirmResolveRef.current?.(false)
        fileConfirmResolveRef.current = resolve
        setFileSendConfirm({ peerId, peerName, paths })
      }),
    [],
  )

  const resolveFileSendConfirm = useCallback(
    async (approved: boolean, trust: boolean) => {
      const pending = fileSendConfirm
      const resolve = fileConfirmResolveRef.current
      fileConfirmResolveRef.current = null
      setFileSendConfirm(null)
      if (approved && trust && pending) {
        try {
          const list = await api.setTrustLevel(pending.peerId, pending.peerName, 1)
          trustedRef.current = list
          setTrustedPeers(list)
        } catch (err) {
          showToast(String(err))
        }
      }
      resolve?.(approved)
    },
    [fileSendConfirm, showToast],
  )

  const sendFilesTo = useCallback(
    async (peerId: string, paths: string[]) => {
      if (paths.length === 0) return false
      if (isShadowPeer(peerId)) {
        const name = shadowName(peerId)
        const checks = await Promise.all(
          paths.map(async (path) => {
            const exists = await api.fileExists(path).catch(() => false)
            const size = exists ? await api.fileSize(path).catch(() => null) : null
            return { path, exists, size }
          }),
        )
        const valid = checks.filter((item) => item.exists)
        if (valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) return false
        for (const item of valid) {
          appendShadowMessage(
            shadowMessage(peerId, name, {
              kind: 'file',
              fileName: item.path.split(/[\\/]/).pop() ?? item.path,
              fileSize: item.size ?? 0,
              filePath: item.path,
            }),
          )
        }
        return true
      }
      if (trustLevelOf(peerId) === 0) {
        const peer = peersRef.current.find((item) => item.id === peerId)
        const history = byPeerRef.current[peerId] ?? []
        const peerName =
          peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
        const approved = await requestFileSendConfirm(peerId, peerName, paths)
        if (!approved) return false
      }
      try {
        const checks = await Promise.all(
          paths.map(async (path) => [path, await api.fileExists(path).catch(() => false)] as const),
        )
        const valid = checks.filter(([, exists]) => exists).map(([path]) => path)
        if (valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) return false
        const messages = await api.sendFiles(peerId, valid)
        // 返回的是创建时快照（状态固定为 sending）；小文件可能在 invoke 返回前就已传完，
        // 用快照合并时不能把本地 done/failed 覆盖回 sending。
        messages.forEach(upsertSnapshot)
        return messages.length > 0
      } catch (err) {
        showToast(String(err))
        return false
      }
    },
    [
      requestFileSendConfirm,
      showToast,
      trustLevelOf,
      upsertSnapshot,
      shadowName,
      appendShadowMessage,
    ],
  )

  const stopTrustTimeout = useCallback(() => {
    if (trustTimeoutRef.current) {
      window.clearTimeout(trustTimeoutRef.current)
      trustTimeoutRef.current = 0
    }
  }, [])

  useEffect(() => () => stopTrustTimeout(), [stopTrustTimeout])

  const startAbsoluteTrust = useCallback(
    async (peerId: string, nickname: string) => {
      try {
        const info = await api.startTrustPairing(peerId)
        stopTrustTimeout()
        setTrustPairing({
          requestId: info.requestId,
          code: info.code,
          peerId: info.peerId,
          peerName: info.peerName || nickname,
          status: 'waiting',
        })
        trustTimeoutRef.current = window.setTimeout(() => {
          trustTimeoutRef.current = 0
          setTrustPairing((prev) =>
            prev && prev.requestId === info.requestId && prev.status === 'waiting'
              ? { ...prev, status: 'failed', message: t('status.trustWaitTimeout') }
              : prev,
          )
          void api.cancelTrustPairing(info.requestId).catch(() => {})
        }, 120_000)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, stopTrustTimeout],
  )

  const cancelAbsoluteTrust = useCallback(async () => {
    const current = trustPairing
    stopTrustTimeout()
    setTrustPairing(null)
    if (current?.status === 'waiting') {
      await api.cancelTrustPairing(current.requestId).catch(() => {})
    }
  }, [trustPairing, stopTrustTimeout])

  const closeAbsoluteTrust = useCallback(() => {
    stopTrustTimeout()
    setTrustPairing(null)
  }, [stopTrustTimeout])

  const handleTrustRequest = useCallback(
    (request: TrustIncomingRequest) => {
      setTrustIncoming(request)
      showToast(
        t('status.trustRequestToast', { name: request.fromName || t('status.aDevice') }),
      )
    },
    [showToast],
  )

  const handleTrustResult = useCallback(
    (result: TrustResultEvent) => {
      stopTrustTimeout()
      setTrustPairing((prev) =>
        prev && prev.requestId === result.requestId
          ? {
              ...prev,
              status: result.approved ? 'success' : 'failed',
              message: result.approved ? undefined : t('status.trustRejectedByPeer'),
            }
          : prev,
      )
      if (result.approved) {
        void api
          .getTrustedPeers()
          .then((list) => {
            trustedRef.current = list
            setTrustedPeers(list)
          })
          .catch(() => {})
      }
    },
    [stopTrustTimeout],
  )

  const handleTrustCancel = useCallback((requestId: string) => {
    setTrustIncoming((prev) => (prev?.requestId === requestId ? null : prev))
  }, [])

  const handleTrustRevoked = useCallback(
    (event: TrustRevokedEvent) => {
      setTrustedPeers((prev) => {
        const next = prev.filter((peer) => peer.id !== event.peerId)
        trustedRef.current = next
        return next
      })
      const timer = accessTimersRef.current[event.peerId]
      if (timer) {
        window.clearTimeout(timer)
        delete accessTimersRef.current[event.peerId]
      }
      setRemoteAccess((prev) => {
        if (!prev[event.peerId]) return prev
        const next = { ...prev }
        delete next[event.peerId]
        return next
      })
      setRemoteClosed({ peerId: event.peerId, status: 'revoked' })
      showToast(
        t('status.trustRevokedToast', { name: event.peerName || t('app.peerDevice') }),
      )
    },
    [showToast],
  )

  const clearAccessTimer = useCallback((peerId: string) => {
    const timer = accessTimersRef.current[peerId]
    if (timer) {
      window.clearTimeout(timer)
      delete accessTimersRef.current[peerId]
    }
  }, [])

  useEffect(
    () => () => {
      Object.values(accessTimersRef.current).forEach((timer) => window.clearTimeout(timer))
      accessTimersRef.current = {}
    },
    [],
  )

  const alertIncomingAccess = useCallback(() => {
    playIncomingSound()
    const win = getCurrentWindow()
    void win.requestUserAttention(UserAttentionType.Critical).catch(() => {})
    if (!isAccessAlertEnabled()) return
    void (async () => {
      try {
        await win.show()
        await win.unminimize()
        await win.setFocus()
        await win.setAlwaysOnTop(true)
        if (await win.isMaximized()) return
        const origin = await win.outerPosition()
        const offsets = [0, -8, 8, -6, 6, -3, 3, 0]
        for (const dx of offsets) {
          await win.setPosition(new PhysicalPosition(origin.x + dx, origin.y))
          await new Promise((resolve) => window.setTimeout(resolve, 35))
        }
      } catch {
        // 窗口操作失败时仍保留提示音与任务栏闪烁
      }
    })()
  }, [])

  const clearAccessAlert = useCallback(() => {
    void getCurrentWindow().requestUserAttention(null).catch(() => {})
  }, [])

  const handleAccessRequest = useCallback(
    (request: RemoteAccessIncomingRequest) => {
      setAccessIncoming(request)
      alertIncomingAccess()
      if (!request.reselect) {
        pushSystemNotice(request.from, t('status.shareRequestNotice'))
      }
      showToast(
        t(
          request.reselect ? 'status.reselectRequestToast' : 'status.accessRequestToast',
          { name: request.fromName || t('status.aDevice') },
        ),
      )
    },
    [alertIncomingAccess, showToast, pushSystemNotice],
  )

  const handleAccessState = useCallback(
    (event: RemoteAccessStateEvent) => {
      clearAccessTimer(event.peerId)
      if (event.status === 'granted') {
        setRemoteAccess((prev) => ({
          ...prev,
          [event.peerId]: { status: 'granted', roots: event.roots },
        }))
        pushSystemNotice(event.peerId, t('status.shareStartedNotice'))
        showToast(
          t('status.accessGrantedToast', { name: event.peerName || t('app.peerDevice') }),
        )
        return
      }
      setRemoteAccess((prev) => {
        if (!prev[event.peerId]) return prev
        const next = { ...prev }
        delete next[event.peerId]
        return next
      })
      setRemoteClosed({ peerId: event.peerId, status: event.status })
      pushSystemNotice(
        event.peerId,
        event.status === 'denied'
          ? t('status.shareDeniedNotice')
          : t('status.shareEndedNotice'),
      )
      if (event.status === 'revoked') {
        showToast(
          event.message ||
            t('status.remoteAccessCut', { name: event.peerName || t('app.peerDevice') }),
        )
      } else {
        showToast(
          event.message ||
            (event.status === 'denied'
              ? t('status.remoteAccessDenied')
              : t('status.remoteAccessEnded')),
        )
      }
    },
    [clearAccessTimer, showToast, pushSystemNotice],
  )

  const handleAccessShared = useCallback(
    (event: RemoteSharedAccessState) => {
      if (event.status === 'active') {
        setSharedAccess((prev) => ({
          ...prev,
          [event.peerId]: { peerName: event.peerName, roots: event.roots },
        }))
        pushSystemNotice(event.peerId, t('status.shareStartedNotice'))
        showToast(
          t('status.peerControllingFiles', { name: event.peerName || t('app.peerDevice') }),
        )
        return
      }
      setSharedAccess((prev) => {
        if (!prev[event.peerId]) return prev
        const next = { ...prev }
        delete next[event.peerId]
        return next
      })
      pushSystemNotice(event.peerId, t('status.shareEndedNotice'))
      showToast(
        t('status.peerAccessDisconnected', { name: event.peerName || t('app.peerDevice') }),
      )
    },
    [showToast, pushSystemNotice],
  )

  const handleRemoteDownload = useCallback(
    (event: RemoteDownloadEvent) => {
      setRemoteDownloads((prev) => ({ ...prev, [event.id]: event }))
      if (event.status === 'done') {
        showToast(t('status.downloadDone', { name: event.fileName }))
      } else if (event.status === 'failed') {
        showToast(event.error || t('status.downloadFailed', { name: event.fileName }))
      }
    },
    [showToast],
  )

  const handleSharedDownload = useCallback(
    (event: SharedDownloadEvent) => {
      const first = !sharedDownloadsRef.current[event.id]
      sharedDownloadsRef.current = { ...sharedDownloadsRef.current, [event.id]: event }
      setSharedDownloads((prev) => ({ ...prev, [event.id]: event }))
      const now = Date.now()
      if (
        first &&
        event.status === 'downloading' &&
        now - lastSharedToastRef.current > 1200
      ) {
        lastSharedToastRef.current = now
        showToast(
          t('status.peerDownloaded', {
            name: event.peerName || t('app.peerDevice'),
            file: event.fileName,
          }),
        )
      }
    },
    [showToast],
  )

  const handleSharedActivity = useCallback((entry: SharedActivityEntry) => {
    setSharedActivity((prev) => [...prev.slice(-199), entry])
  }, [])

  const respondTrustRequest = useCallback(
    async (requestId: string, code: string, accept: boolean) => {
      try {
        const list = await api.respondTrustRequest(requestId, code, accept)
        trustedRef.current = list
        setTrustedPeers(list)
        setTrustIncoming(null)
        showToast(accept ? t('status.trustEstablished') : t('status.pairingRejected'))
        return null
      } catch (err) {
        const message = String(err)
        showToast(message)
        return message
      }
    },
    [showToast],
  )

  /** 等待对方授权超时后清理会话并返回聊天 */
  const armAccessTimeout = useCallback(
    (peerId: string, deadline: number) => {
      accessTimersRef.current[peerId] = window.setTimeout(() => {
        delete accessTimersRef.current[peerId]
        setRemoteAccess((prev) => {
          if (prev[peerId]?.status !== 'pending') return prev
          const next = { ...prev }
          delete next[peerId]
          return next
        })
        void api.stopRemoteAccess(peerId).catch(() => {})
        setRemoteClosed({ peerId, status: 'timeout' })
        pushSystemNotice(peerId, t('status.shareTimeoutNotice'))
        showToast(t('status.remoteAccessTimeout'))
      }, Math.max(0, deadline - Date.now()))
    },
    [showToast, pushSystemNotice],
  )

  const startRemoteAccess = useCallback(
    async (peerId: string) => {
      clearAccessTimer(peerId)
      const deadline = Date.now() + ACCESS_REQUEST_TIMEOUT
      setRemoteAccess((prev) => ({ ...prev, [peerId]: { status: 'pending', roots: [], deadline } }))
      try {
        await api.startRemoteAccess(peerId)
        pushSystemNotice(peerId, t('status.shareRequestSelfNotice'))
        const name =
          peersRef.current.find((peer) => peer.id === peerId)?.nickname || t('app.peerDevice')
        showToast(t('status.remoteAccessRequested', { name }))
        armAccessTimeout(peerId, deadline)
      } catch (err) {
        setRemoteAccess((prev) => {
          if (!prev[peerId]) return prev
          const next = { ...prev }
          delete next[peerId]
          return next
        })
        showToast(String(err))
      }
    },
    [armAccessTimeout, clearAccessTimer, showToast, pushSystemNotice],
  )

  /** 访问者请求对方重新选择共享目录，回到等待界面 */
  const requestRemoteReselect = useCallback(
    async (peerId: string) => {
      clearAccessTimer(peerId)
      try {
        await api.requestRemoteReselect(peerId)
      } catch (err) {
        showToast(String(err))
        return
      }
      const name =
        peersRef.current.find((peer) => peer.id === peerId)?.nickname || t('app.peerDevice')
      const deadline = Date.now() + ACCESS_REQUEST_TIMEOUT
      setRemoteAccess((prev) => ({
        ...prev,
        [peerId]: { status: 'pending', roots: prev[peerId]?.roots ?? [], deadline },
      }))
      showToast(t('status.reselectRequested', { name }))
      armAccessTimeout(peerId, deadline)
    },
    [armAccessTimeout, clearAccessTimer, showToast],
  )

  const stopRemoteAccess = useCallback(
    async (peerId: string) => {
      clearAccessTimer(peerId)
      const wasGranted = remoteAccessRef.current[peerId]?.status === 'granted'
      setRemoteAccess((prev) => {
        if (!prev[peerId]) return prev
        const next = { ...prev }
        delete next[peerId]
        return next
      })
      try {
        await api.stopRemoteAccess(peerId)
      } catch {
        /* 网络断开时本地会话已结束 */
      }
      if (wasGranted) pushSystemNotice(peerId, t('status.shareSelfEndedNotice'))
      showToast(t('status.remoteAccessDisconnected'))
    },
    [clearAccessTimer, showToast, pushSystemNotice],
  )

  /** 定时探测远程会话；对方停止共享后立即关闭远程文件页 */
  const checkRemoteAccess = useCallback(
    async (peerId: string) => {
      try {
        const alive = await api.remoteAccessAlive(peerId)
        if (alive) return
        setRemoteAccess((prev) => {
          if (!prev[peerId]) return prev
          const next = { ...prev }
          delete next[peerId]
          return next
        })
        setRemoteClosed({ peerId, status: 'revoked' })
        pushSystemNotice(peerId, t('status.shareEndedNotice'))
        showToast(t('status.peerEndedRemoteAccess'))
      } catch {
        /* 网络波动时不主动结束，等待下次检查 */
      }
    },
    [showToast, pushSystemNotice],
  )

  const clearRemoteClosed = useCallback(() => setRemoteClosed(null), [])

  const respondAccessRequest = useCallback(
    async (requestId: string, approved: boolean, roots: string[]) => {
      clearAccessAlert()
      const pending = accessIncoming?.requestId === requestId ? accessIncoming : null
      try {
        await api.respondRemoteAccess(requestId, approved, roots)
        setAccessIncoming(null)
        if (pending) {
          pushSystemNotice(
            pending.from,
            approved
              ? t('status.shareStartedNotice')
              : t('status.shareDeniedSelfNotice'),
          )
        }
        showToast(
          approved ? t('status.foldersShared', { n: roots.length }) : t('status.accessDeclined'),
        )
        return null
      } catch (err) {
        const message = String(err)
        showToast(message)
        return message
      }
    },
    [clearAccessAlert, showToast, accessIncoming, pushSystemNotice],
  )

  const listRemoteAccess = useCallback(
    (peerId: string, path: string) => api.listRemoteAccess(peerId, path),
    [],
  )

  const remoteAccessPreviewUrl = useCallback(
    (peerId: string, path: string) => api.remoteAccessPreviewUrl(peerId, path),
    [],
  )

  const downloadRemoteFile = useCallback(
    async (peerId: string, path: string, name?: string) => {
      try {
        const saved = await api.downloadRemoteAccessFile(peerId, path, name)
        showToast(t('status.savedToReceiveDir', { name: saved.split(/[\\/]/).pop() ?? '' }))
        return saved
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  const downloadRemoteSelection = useCallback(
    async (peerId: string, items: RemoteSelectionItem[]) => {
      if (items.length === 0) return null
      try {
        const saved = await api.downloadRemoteAccessSelection(peerId, items)
        showToast(t('status.batchDownloadDone', { name: saved.split(/[\\/]/).pop() ?? '' }))
        return saved
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  const prepareRemoteDrag = useCallback(
    async (peerId: string, items: RemoteSelectionItem[]) => {
      if (items.length === 0) return null
      try {
        return await api.prepareRemoteDrag(peerId, items)
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  const startRemoteDownload = useCallback(
    async (peerId: string, path: string, name?: string) => {
      try {
        return await api.startRemoteDownload(peerId, path, name)
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  const pauseRemoteDownload = useCallback(
    (id: string) => {
      setRemoteDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'paused' } } : prev,
      )
      void api.pauseRemoteDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const resumeRemoteDownload = useCallback(
    (id: string) => {
      setRemoteDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'downloading' } } : prev,
      )
      void api.resumeRemoteDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const cancelRemoteDownload = useCallback(
    (id: string) => {
      setRemoteDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'canceled' } } : prev,
      )
      void api.cancelRemoteDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const pauseSharedDownload = useCallback(
    (id: string) => {
      setSharedDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'paused' } } : prev,
      )
      void api.pauseSharedDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const resumeSharedDownload = useCallback(
    (id: string) => {
      setSharedDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'downloading' } } : prev,
      )
      void api.resumeSharedDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const cancelSharedDownload = useCallback(
    (id: string) => {
      setSharedDownloads((prev) =>
        prev[id] ? { ...prev, [id]: { ...prev[id], status: 'canceled' } } : prev,
      )
      void api.cancelSharedDownload(id).catch((err) => showToast(String(err)))
    },
    [showToast],
  )

  const dismissRemoteDownload = useCallback((id: string) => {
    setRemoteDownloads((prev) => {
      if (!prev[id]) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  const dismissSharedDownload = useCallback((id: string) => {
    sharedDownloadsRef.current = Object.fromEntries(
      Object.entries(sharedDownloadsRef.current).filter(([key]) => key !== id),
    )
    setSharedDownloads((prev) => {
      if (!prev[id]) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  const disconnectSharedAccess = useCallback(
    async (peerId: string) => {
      try {
        await api.disconnectRemoteAccess(peerId)
        pushSystemNotice(peerId, t('status.shareSelfEndedNotice'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, pushSystemNotice],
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
    const newStatus = transfer.status as ChatMessage['status']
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
          status: newStatus,
        }
      })
      return changed ? { ...prev, [transfer.peerId]: next } : prev
    })
    if (transfer.peerId === activeRef.current) {
      setChatMessages((prev) =>
        prev.map((item) =>
          item.id === transfer.id
            ? {
                ...item,
                transferred: transfer.transferred,
                fileSize: item.fileSize ?? transfer.size,
                status: newStatus,
              }
            : item,
        ),
      )
    }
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
    setChatMessages((prev) => {
      const filtered = prev.filter((message) => message.id !== id)
      return filtered.length === prev.length ? prev : filtered
    })
    void api.getFavoriteFiles().then(setFavoriteFiles).catch(() => {})
  }, [])

  const handleCleared = useCallback(({ peerId, messages }: MessagesClearedEvent) => {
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
    setSystemNotices((prev) => {
      if (!(peerId in prev)) return prev
      const next = { ...prev }
      delete next[peerId]
      return next
    })
    if (activeRef.current === peerId) {
      setChatMessages(messages)
      setHasMore(false)
    }
    void api.getFavoriteFiles().then(setFavoriteFiles).catch(() => {})
  }, [])

  const handleDrop = useCallback(
    (paths: string[], screenX: number, screenY: number) => {
      // 计算 drop 点相对于窗口底部的距离
      const windowBottom = window.screenY + window.innerHeight
      const distanceToBottom = windowBottom - screenY
      const inComposer = distanceToBottom <= COMPOSER_DROP_ZONE

      // 落在设备列表的设备上 → 直接发送给该设备（外部文件与应用内文件均支持）
      const dropPeerId =
        dragOverPeerRef.current ?? dropPeerAt(elementAt(screenX, screenY))
      if (dropPeerId) {
        void sendFilesTo(dropPeerId, paths)
        return
      }

      if (selfDragRef.current) {
        // 应用内拖拽只有放到输入框才加入待发送区，其它区域忽略
        if (!inComposer) return
        const peerId = activeRef.current
        if (!peerId) {
          showToast(t('status.openChatFirst'))
          return
        }
        dropRequestIdRef.current += 1
        setDropRequest({ id: dropRequestIdRef.current, peerId, paths })
        return
      }

      const peerId = activeRef.current
      if (!peerId) {
        showToast(t('status.openChatFirst'))
        return
      }

      if (inComposer) {
        // 落在 composer / 输入框区域 → 生成预览图，不立即发送
        dropRequestIdRef.current += 1
        setDropRequest({ id: dropRequestIdRef.current, peerId, paths })
      } else {
        // 外部文件落在消息窗口区域 → 直接发送
        void sendFilesTo(peerId, paths)
      }
    },
    [sendFilesTo, showToast],
  )

  const handleDragOver = useCallback((screenX: number, screenY: number) => {
    const windowBottom = window.screenY + window.innerHeight
    setDragOverComposer(windowBottom - screenY <= COMPOSER_DROP_ZONE)
    const element = elementAt(screenX, screenY)
    const peerId = dropPeerAt(element)
    dragOverPeerRef.current = peerId
    setDragOverPeerId(peerId)
    setDragOverSection(
      element?.closest<HTMLElement>('[data-drag-section]')?.dataset.dragSection ?? null,
    )
    setDragOverSidebar(Boolean(element?.closest('.sidebar')))
  }, [])

  const handleNativeDragEnd = useCallback(() => {
    selfDragRef.current = false
  }, [])

  const dragging = useLanEvents({
    onPeers: setPeers,
    onMessage: handleIncoming,
    onRemoved: handleRemoved,
    onCleared: handleCleared,
    onTransfer: handleTransfer,
    onNotice: showToast,
    onTrustRequest: handleTrustRequest,
    onTrustResult: handleTrustResult,
    onTrustCancel: handleTrustCancel,
    onTrustRevoked: handleTrustRevoked,
    onAccessRequest: handleAccessRequest,
    onAccessState: handleAccessState,
    onAccessShared: handleAccessShared,
    onRemoteDownload: handleRemoteDownload,
    onSharedDownload: handleSharedDownload,
    onSharedActivity: handleSharedActivity,
    onDrop: handleDrop,
    onDragOver: handleDragOver,
    onNativeDragEnd: handleNativeDragEnd,
  })

  useEffect(() => {
    if (!dragging) {
      setDragOverComposer(false)
      setDragOverPeerId(null)
      setDragOverSection(null)
      setDragOverSidebar(false)
      dragOverPeerRef.current = null
    }
  }, [dragging])

  /** 收藏列表：后端持久化收藏 + 本机影分身收藏 */
  const collectFavoriteFiles = useCallback(async () => {
    const backend = await api.getFavoriteFiles()
    const shadowFavorites = loadShadowPeers()
      .flatMap((peer) => loadShadowMessages(peer.id))
      .filter((message) => message.favorited)
    const ids = new Set(backend.map((message) => message.id))
    return [...backend, ...shadowFavorites.filter((message) => !ids.has(message.id))]
  }, [])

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
          } catch { /* 文件不可读时跳过 */ }
        }
        if (!content.trim()) continue
        try {
          const note = await api.createNote({
            title: '',
            content,
            color: randomNoteColor(),
            source: 'message',
            sourceMessageId: message.id,
          })
          if (note) {
            list = [...list, note]
            covered.add(message.id)
          }
        } catch { /* 单条迁移失败不影响其他便签 */ }
      }
      return list
    },
    [],
  )

  const start = useCallback(
    async (nickname: string, downloadDir?: string) => {
      if (startingRef.current) return
      startingRef.current = true
      setStarting(true)
      try {
        const info = await api.startApp(nickname, downloadDir)
        const [peerList, summaries, favorites, trusted, storedNotes] = await Promise.all([
          api.getPeers(),
          api.getHistorySummaries(),
          collectFavoriteFiles(),
          api.getTrustedPeers(),
          api.getNotes(),
        ])
        setSelf(info)
        setPeers(peerList)
        setByPeer(groupHistory(summaries))
        setFavoriteFiles(favorites)
        setNotes(await migrateFavoriteNotes(favorites, storedNotes))
        trustedRef.current = trusted
        setTrustedPeers(trusted)
      } catch (err) {
        showToast(String(err))
      } finally {
        startingRef.current = false
        setStarting(false)
      }
    },
    [collectFavoriteFiles, migrateFavoriteNotes, showToast],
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
    [loadPage],
  )

  const closeChat = useCallback(() => {
    activeRef.current = null
    pagePeerRef.current = null
    setActivePeerId(null)
    setChatMessages([])
    setHasMore(false)
    setDropRequest(null)
  }, [])

  const refreshPeers = useCallback(async () => {
    try {
      setPeers(await api.getPeers())
      showToast(t('status.rescanDone'))
    } catch (err) {
      showToast(String(err))
    }
  }, [showToast])

  const loadFavoriteFiles = useCallback(async () => {
    try {
      setFavoriteFiles(await collectFavoriteFiles())
    } catch (err) {
      showToast(String(err))
    }
  }, [collectFavoriteFiles, showToast])

  /** 收藏消息时生成对应便签；富文本文件先读取 HTML 内容 */
  const ensureMessageNote = useCallback(async (message: ChatMessage) => {
    let content = message.kind === 'text' ? message.text ?? '' : ''
    if (!content.trim() && message.filePath && isRichTextFileName(message.fileName)) {
      try {
        const res = await fetch(convertFileSrc(message.filePath))
        if (res.ok) content = await res.text()
      } catch { /* 文件不可读时跳过 */ }
    }
    if (!content.trim()) return
    try {
      const note = await api.createNote({
        title: '',
        content,
        color: randomNoteColor(),
        source: 'message',
        sourceMessageId: message.id,
      })
      if (note) {
        setNotes((prev) => (prev.some((item) => item.id === note.id) ? prev : [...prev, note]))
      }
    } catch { /* 便签创建失败不影响收藏本身 */ }
  }, [])

  /** 取消收藏时同步移除由该消息生成的便签 */
  const removeMessageNote = useCallback(async (messageId: string) => {
    try {
      await api.deleteNoteByMessage(messageId)
    } catch { /* 忽略 */ }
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
          color: color || randomNoteColor(),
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
    } catch { /* 忽略 */ }
  }, [])

  const reorderNotes = useCallback((ids: string[]) => {
    setNotes((prev) => {
      const map = new Map(prev.map((note) => [note.id, note]))
      return ids.map((id) => map.get(id)).filter((note): note is Note => Boolean(note))
    })
    void api.reorderNotes(ids).catch(() => {})
  }, [])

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
        if (next) void ensureMessageNote(updated)
        else void removeMessageNote(id)
        showToast(next ? t('status.favorited') : t('status.unfavorited'))
        return
      }
      try {
        const updated = await api.setMessageFavorite(id, next)
        if (updated) {
          upsertMessage(updated)
          setFavoriteFiles((prev) =>
            next ? mergeMessage(prev, updated) : prev.filter((message) => message.id !== id),
          )
          if (next) void ensureMessageNote(updated)
          else void removeMessageNote(id)
        }
        await loadFavoriteFiles()
        showToast(next ? t('status.favorited') : t('status.unfavorited'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [
      byPeer,
      chatMessages,
      ensureMessageNote,
      favoriteFiles,
      loadFavoriteFiles,
      removeMessageNote,
      showToast,
      upsertMessage,
    ],
  )

  const sendText = useCallback(
    async (text: string, rich = false) => {
      const peerId = activeRef.current
      if (!peerId) return
      if (isShadowPeer(peerId)) {
        appendShadowMessage(
          shadowMessage(peerId, shadowName(peerId), { kind: 'text', text, rich }),
        )
        return
      }
      try {
        const message = await api.sendText(peerId, text, rich)
        upsertMessage(message)
        if (message.status === 'pending') showToast(t('status.peerOfflineQueued'))
        else if (message.kind === 'file') showToast(t('status.longTextSentAsFile'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage, appendShadowMessage, shadowName],
  )

  const sendMessagesTo = useCallback(
    async (peerId: string, messages: ChatMessage[]) => {
      if (!messages.length) return
      if (isShadowPeer(peerId)) {
        const name = shadowName(peerId)
        for (const message of messages) {
          if (message.kind === 'text') {
            appendShadowMessage(
              shadowMessage(peerId, name, {
                kind: 'text',
                text: message.text ?? '',
                rich: message.rich,
              }),
            )
          }
        }
        const paths = messages
          .filter((message) => message.kind !== 'text' && message.filePath)
          .map((message) => message.filePath as string)
        if (paths.length) await sendFilesTo(peerId, paths)
        return
      }
      try {
        let didSend = false
        const texts = messages.filter((message) => message.kind === 'text')
        for (const message of texts) {
          const sent = await api.sendText(peerId, message.text ?? '', Boolean(message.rich))
          upsertMessage(sent)
          didSend = true
        }
        const paths = messages
          .filter((message) => message.kind !== 'text' && message.filePath)
          .map((message) => message.filePath as string)
        if (paths.length && (await sendFilesTo(peerId, paths))) didSend = true
        if (didSend) showToast(t('status.sent'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [sendFilesTo, showToast, upsertMessage, appendShadowMessage, shadowName],
  )

  const pickFiles = useCallback(async () => {
    const peerId = activeRef.current
    if (!peerId) return
    try {
      const selected = await open({
        multiple: true,
        title: t('status.pickFilesTitle'),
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
            showToast(t('status.fileInvalid'))
            return
          }
          const name = path.split(/[\\/]/).pop() || path
          if (isExecutableFile(name)) {
            executableRef.current = { path, name }
            setExecutableOpen({ path, name })
            return
          }
          return api.openPath(path).catch(() => showToast(t('status.fileInvalid')))
        })
        .catch(() => showToast(t('status.fileInvalid')))
    },
    [showToast],
  )

  /** 用户确认是否运行可执行文件 */
  const resolveExecutableOpen = useCallback(
    (approved: boolean) => {
      const current = executableRef.current
      executableRef.current = null
      setExecutableOpen(null)
      if (current && approved) {
        void api.openPath(current.path).catch(() => showToast(t('status.fileInvalid')))
      }
    },
    [showToast],
  )

  const revealFile = useCallback(
    (path: string) => {
      void api.fileExists(path)
        .then((exists) => {
          if (!exists) {
            showToast(t('status.fileInvalid'))
            return
          }
          return api.revealInFolder(path).catch(() => showToast(t('status.fileInvalid')))
        })
        .catch(() => showToast(t('status.fileInvalid')))
    },
    [showToast],
  )

  const openDownloadDir = useCallback(() => {
    if (!self) return
    api.openPath(self.downloadDir).catch(() => showToast(t('status.receiveDirMissing')))
  }, [self, showToast])

  const setDownloadDir = useCallback(
    async (path: string) => {
      const info = await api.setDownloadDir(path)
      setSelf(info)
      showToast(t('status.receiveDirUpdated'))
    },
    [showToast],
  )

  const setNickname = useCallback(
    async (nickname: string) => {
      const info = await api.setNickname(nickname)
      setSelf(info)
      showToast(t('status.nicknameUpdated'))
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
    async (peerId: string) => {
      if (isShadowPeer(peerId)) {
        saveShadowMessages(peerId, [])
        handleCleared({ peerId, messages: [] })
        showToast(t('status.chatCleared'))
        return
      }
      try {
        const remaining = await api.clearMessages(peerId, true)
        handleCleared({ peerId, messages: remaining })
        showToast(t('status.chatCleared'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [handleCleared, showToast],
  )

  const setTrustLevel = useCallback(
    async (peerId: string, nickname: string, level: number) => {
      try {
        // 别名仅用于本机显示，写入信任记录时始终使用设备真实昵称
        const history = byPeerRef.current[peerId] ?? []
        const realName =
          peersRef.current.find((peer) => peer.id === peerId)?.nickname ||
          trustedRef.current.find((peer) => peer.id === peerId)?.nickname ||
          history[history.length - 1]?.peerName ||
          nickname
        const list = await api.setTrustLevel(peerId, realName, level)
        trustedRef.current = list
        setTrustedPeers(list)
        showToast(level === 0 ? t('status.trustOff') : t('status.trustNormal'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  /** 设置设备别名，留空则恢复设备真实昵称 */
  const setDeviceAlias = useCallback(
    (peerId: string, alias: string) => {
      const next = alias.trim()
      setAliases((prev) => {
        const copy = { ...prev }
        if (next) copy[peerId] = next
        else delete copy[peerId]
        saveDeviceAliases(copy)
        return copy
      })
      showToast(t('status.aliasSaved'))
    },
    [showToast],
  )

  const deleteOfflineConversation = useCallback(
    async (peerId: string) => {
      try {
        const remaining = await api.clearMessages(peerId, false)
        handleCleared({ peerId, messages: remaining })
        if (activeRef.current === peerId) closeChat()
        showToast(t('status.offlineChatDeleted'))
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
          showToast(t('status.fileInvalid'))
          return
        }
        const saved = await api.downloadFile(path)
        showToast(t('status.savedToReceiveDir', { name: saved.split(/[\\/]/).pop() ?? '' }))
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
          showToast(t('status.fileInvalid'))
          return
        }
        const name = fileName?.split(/[\\/]/).pop() || 'image.png'
        const ext = name.includes('.') ? name.split('.').pop() : ''
        const target = await save({
          title: t('status.saveAsTitle'),
          defaultPath: name,
          filters: ext ? [{ name: t('status.imageFileFilter'), extensions: [ext] }] : [],
        })
        if (!target) return
        await api.saveFileAs(path, target)
        showToast(t('status.savedToPath'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const startNativeDrag = useCallback(
    (paths: string[] | string, shiftKey: boolean) => {
      if (shiftKey) return
      selfDragRef.current = true
      api
        .startNativeDrag(paths, () => {
          selfDragRef.current = false
        })
        .catch((err) => {
          selfDragRef.current = false
          showToast(t('status.nativeDragFailed', { error: String(err) }))
        })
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
        if (!context) throw new Error(t('status.canvasUnavailable'))
        context.drawImage(bitmap, 0, 0)
        bitmap.close()
        const pngBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((result) => {
            if (result) resolve(result)
            else reject(new Error(t('status.imageConvertFailed')))
          }, 'image/png')
        })
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
        showToast(t('status.imageCopied'))
      } catch (err) {
        showToast(t('status.copyImageFailed', { error: String(err) }))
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
        showToast(t('status.receiveCanceled'))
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

  const confirmSend = useCallback(
    async (id: string) => {
      try {
        await api.confirmSend(id)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const cancelSend = useCallback(
    async (id: string) => {
      try {
        await api.cancelSend(id)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast],
  )

  const openUrl = useCallback((url: string) => {
    api.openUrl(url).catch(() => window.open(url, '_blank', 'noopener,noreferrer'))
  }, [])

  /** 应用本机别名后的展示数据，仅影响界面显示 */
  const displayPeers = useMemo(
    () => peers.map((peer) => (aliases[peer.id] ? { ...peer, nickname: aliases[peer.id] } : peer)),
    [peers, aliases],
  )

  const displayTrustedPeers = useMemo(
    () =>
      trustedPeers.map((peer) =>
        aliases[peer.id] ? { ...peer, nickname: aliases[peer.id] } : peer,
      ),
    [trustedPeers, aliases],
  )

  const displayChatMessages = useMemo(
    () =>
      chatMessages.map((message) =>
        aliases[message.peerId] ? { ...message, peerName: aliases[message.peerId] } : message,
      ),
    [chatMessages, aliases],
  )

  const displayFavoriteFiles = useMemo(
    () =>
      favoriteFiles.map((message) =>
        aliases[message.peerId] ? { ...message, peerName: aliases[message.peerId] } : message,
      ),
    [favoriteFiles, aliases],
  )

  const displaySharedAccess = useMemo(() => {
    const result: Record<string, { peerName: string; roots: string[] }> = {}
    Object.entries(sharedAccess).forEach(([id, info]) => {
      result[id] = aliases[id] ? { ...info, peerName: aliases[id] } : info
    })
    return result
  }, [sharedAccess, aliases])

  const offline = useMemo(
    () =>
      buildOfflineConversations(peers, byPeer).map((item) =>
        aliases[item.id] ? { ...item, name: aliases[item.id] } : item,
      ),
    [peers, byPeer, aliases],
  )

  const activePeer = useMemo(() => {
    if (activePeerId && isShadowPeer(activePeerId)) {
      const shadow = shadowPeers.find((item) => item.id === activePeerId)
      if (!shadow) return null
      return {
        id: shadow.id,
        name: aliases[shadow.id] ?? shadow.name,
        ip: '',
        port: 0,
        online: true,
      }
    }
    const resolved = resolveActivePeer(activePeerId, peers, byPeer, trustedPeers)
    if (!resolved) return null
    return aliases[resolved.id] ? { ...resolved, name: aliases[resolved.id] } : resolved
  }, [activePeerId, peers, byPeer, trustedPeers, aliases, shadowPeers])

  return {
    self,
    peers: displayPeers,
    byPeer,
    chatMessages: displayChatMessages,
    hasMore,
    loadingMore,
    loadMoreMessages,
    favoriteFiles: displayFavoriteFiles,
    loadFavoriteFiles,
    toggleFavorite,
    notes,
    createNote,
    updateNote,
    deleteNote,
    changeNoteColor,
    reorderNotes,
    trustedPeers: displayTrustedPeers,
    aliases,
    setDeviceAlias,
    shadowPeers,
    createShadowDevice,
    deleteShadowDevice,
    reorderShadowDevice,
    toggleShadowPin,
    setTrustLevel,
    fileSendConfirm,
    resolveFileSendConfirm,
    confirmSend,
    cancelSend,
    executableOpen,
    resolveExecutableOpen,
    trustPairing,
    trustIncoming,
    startAbsoluteTrust,
    cancelAbsoluteTrust,
    closeAbsoluteTrust,
    respondTrustRequest,
    trustLevelOf,
    accessIncoming,
    remoteAccess,
    remoteClosed,
    clearRemoteClosed,
    systemNotices,
    startRemoteAccess,
    requestRemoteReselect,
    stopRemoteAccess,
    checkRemoteAccess,
    respondAccessRequest,
    listRemoteAccess,
    remoteAccessPreviewUrl,
    downloadRemoteFile,
    downloadRemoteSelection,
    prepareRemoteDrag,
    startRemoteDownload,
    pauseRemoteDownload,
    resumeRemoteDownload,
    cancelRemoteDownload,
    dismissRemoteDownload,
    remoteDownloads,
    sharedDownloads,
    sharedActivity,
    pauseSharedDownload,
    resumeSharedDownload,
    cancelSharedDownload,
    dismissSharedDownload,
    sharedAccess: displaySharedAccess,
    disconnectSharedAccess,
    activePeerId,
    unread,
    prefill,
    starting,
    dragging,
    dragOverComposer,
    dragOverPeerId,
    dragOverSection,
    dragOverSidebar,
    dropRequest,
    toast,
    offline,
    activePeer,
    start,
    openChat,
    closeChat,
    refreshPeers,
    sendText,
    sendFilesTo,
    sendMessagesTo,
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
