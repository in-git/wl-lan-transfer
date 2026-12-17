import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { PhysicalPosition } from '@tauri-apps/api/dpi'
import { getCurrentWindow, UserAttentionType } from '@tauri-apps/api/window'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { isAccessAlertEnabled } from '../../lib/accessAlert'
import { playIncomingSound } from '../../lib/sound'
import type {
  AccessSnapshot,
  Peer,
  RemoteAccessIncomingRequest,
  RemoteAccessRequestCancelledEvent,
  RemoteAccessSessionState,
  RemoteAccessStateEvent,
  RemoteDownloadEvent,
  RemoteEntry,
  RemoteSelectionItem,
  RemoteSharedAccessState,
  SharedActivityEntry,
  SharedDownloadEvent,
} from '../../types'
import { ACCESS_REQUEST_TIMEOUT } from './constants'

interface RemoteAccessDeps {
  showToast: (text: string) => void
  pushSystemNotice: (peerId: string, text: string) => void
  /** 供稳定回调读取最新在线设备，避免频繁重建事件订阅 */
  peersRef: MutableRefObject<Peer[]>
}

/** 远程访问（双向共享）会话、下载任务与共享监控状态 */
export function useRemoteAccess({ showToast, pushSystemNotice, peersRef }: RemoteAccessDeps) {
  /** 收到的远程访问申请 */
  const [accessIncoming, setAccessIncoming] = useState<RemoteAccessIncomingRequest | null>(null)
  const [remoteAccess, setRemoteAccess] = useState<Record<string, RemoteAccessSessionState>>({})
  /** 远程访问被拒绝/撤销/超时时通知界面返回聊天 */
  const [remoteClosed, setRemoteClosed] = useState<{ peerId: string; status: string } | null>(null)
  const [sharedAccess, setSharedAccess] = useState<
    Record<string, { peerName: string; roots: string[] }>
  >({})
  const [remoteDownloads, setRemoteDownloads] = useState<Record<string, RemoteDownloadEvent>>({})
  const [sharedDownloads, setSharedDownloads] = useState<Record<string, SharedDownloadEvent>>({})
  const [sharedActivity, setSharedActivity] = useState<SharedActivityEntry[]>([])

  const remoteAccessRef = useRef<Record<string, RemoteAccessSessionState>>({})
  const sharedDownloadsRef = useRef<Record<string, SharedDownloadEvent>>({})
  const lastSharedToastRef = useRef(0)
  const accessIncomingRef = useRef<RemoteAccessIncomingRequest | null>(null)
  /** 远程访问申请超时定时器，按设备 ID */
  const accessTimersRef = useRef<Record<string, number>>({})
  /** 无待处理远程申请时是否已取消过窗口置顶 */
  const topResetRef = useRef(false)

  useEffect(() => {
    remoteAccessRef.current = remoteAccess
  }, [remoteAccess])

  useEffect(() => {
    accessIncomingRef.current = accessIncoming
  }, [accessIncoming])

  useEffect(() => {
    if (accessIncoming) {
      // 有待处理申请时窗口可能被置顶，复位标记等结束再取消置顶
      topResetRef.current = false
      return
    }
    // 同一次“无申请”状态只取消一次置顶，避免 StrictMode 或重复渲染重复 IPC
    if (topResetRef.current) return
    topResetRef.current = true
    void getCurrentWindow().setAlwaysOnTop(false).catch(() => {})
  }, [accessIncoming])

  useEffect(
    () => () => {
      Object.values(accessTimersRef.current).forEach((timer) => window.clearTimeout(timer))
      accessTimersRef.current = {}
    },
    [],
  )

  const clearAccessTimer = useCallback((peerId: string) => {
    const timer = accessTimersRef.current[peerId]
    if (timer) {
      window.clearTimeout(timer)
      delete accessTimersRef.current[peerId]
    }
  }, [])

  /** 信任被撤销时立即清理对应的远程访问会话 */
  const revokePeerAccess = useCallback(
    (peerId: string) => {
      clearAccessTimer(peerId)
      setRemoteAccess((prev) => {
        if (!prev[peerId]) return prev
        const next = { ...prev }
        delete next[peerId]
        return next
      })
      setRemoteClosed({ peerId, status: 'revoked' })
    },
    [clearAccessTimer],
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

  /** 控制方取消了申请：关闭授权弹窗并提示 */
  const handleAccessRequestCancelled = useCallback(
    (event: RemoteAccessRequestCancelledEvent) => {
      const current = accessIncomingRef.current
      if (!current || current.requestId !== event.requestId) return
      setAccessIncoming(null)
      clearAccessAlert()
      showToast(t('ui.peerCanceledAccess'))
    },
    [clearAccessAlert, showToast],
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
    [armAccessTimeout, clearAccessTimer, showToast, pushSystemNotice, peersRef],
  )

  /** 访问者请求对方重新选择共享目录，回到等待界面 */
  const requestRemoteReselect = useCallback(
    async (peerId: string) => {
      clearAccessTimer(peerId)
      // 后端会话可能已因授权撤销被清理：先探测存活，
      // 失效时不再报「远程访问未授权」，直接退回全新申请流程
      let alive = false
      try {
        alive = await api.remoteAccessAlive(peerId)
      } catch {
        alive = false
      }
      if (!alive) {
        await startRemoteAccess(peerId)
        return
      }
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
    [armAccessTimeout, clearAccessTimer, showToast, peersRef, startRemoteAccess],
  )

  const stopRemoteAccess = useCallback(
    async (peerId: string) => {
      clearAccessTimer(peerId)
      const wasGranted = remoteAccessRef.current[peerId]?.status === 'granted'
      const wasPending = remoteAccessRef.current[peerId]?.status === 'pending'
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
      showToast(wasPending ? t('ui.canceledAccess') : t('status.remoteAccessDisconnected'))
    },
    [clearAccessTimer, showToast, pushSystemNotice],
  )

  /**
   * 用后端快照纠正界面状态：事件丢失、进程重启或对端静默断开后，
   * 界面不会继续停留在「已连接 / 正在被访问」。
   */
  const reconcileAccessState = useCallback(async () => {
    let snapshot: AccessSnapshot
    try {
      snapshot = await api.getAccessState()
    } catch {
      return
    }
    const shared: Record<string, { peerName: string; roots: string[] }> = {}
    snapshot.shared.forEach((item) => {
      shared[item.peerId] = { peerName: item.peerName, roots: item.roots }
    })
    setSharedAccess(shared)

    const sessionIds = new Set(snapshot.sessions.map((item) => item.peerId))
    const next: Record<string, RemoteAccessSessionState> = {}
    const dropped: string[] = []
    Object.entries(remoteAccessRef.current).forEach(([peerId, state]) => {
      // 本地待授权申请后端还没有会话，保留倒计时
      if (state.status === 'pending') next[peerId] = state
      else if (!sessionIds.has(peerId)) dropped.push(peerId)
    })
    snapshot.sessions.forEach((item) => {
      if (next[item.peerId]?.status === 'pending') return
      next[item.peerId] = { status: 'granted', roots: item.roots }
    })
    setRemoteAccess((prev) => {
      const same =
        Object.keys(prev).length === Object.keys(next).length &&
        Object.keys(next).every((id) => {
          const before = prev[id]
          const after = next[id]
          return Boolean(
            before &&
              before.status === after.status &&
              before.roots.join('\n') === after.roots.join('\n'),
          )
        })
      return same ? prev : next
    })
    if (dropped.length > 0) {
      setRemoteClosed({ peerId: dropped[0], status: 'revoked' })
      pushSystemNotice(dropped[0], t('status.shareEndedNotice'))
    }
  }, [pushSystemNotice])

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
        // 会话可能已在后端被清理（如撤销通知丢失）：用快照对账，避免界面停在已连接
        void reconcileAccessState()
      }
    },
    [showToast, pushSystemNotice, reconcileAccessState],
  )

  const clearRemoteClosed = useCallback(() => setRemoteClosed(null), [])

  const respondAccessRequest = useCallback(
    async (requestId: string, approved: boolean, roots: string[]) => {
      clearAccessAlert()
      const pending = accessIncoming?.requestId === requestId ? accessIncoming : null
      try {
        await api.respondRemoteAccess(requestId, approved, roots)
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
        setAccessIncoming(null)
        return null
      } catch (err) {
        const message = String(err)
        showToast(message)
        if (!approved) {
          // 拒绝失败（如申请已过期、对方已取消）也要关闭弹窗，避免悬挂
          setAccessIncoming(null)
          return null
        }
        return message
      }
    },
    [clearAccessAlert, showToast, accessIncoming, pushSystemNotice],
  )

  /** 双击打开远程文件：size+modified 命中本地缓存直接打开，否则重新下载到 SharedFolder */
  const openRemoteFile = useCallback(
    async (peerId: string, entry: RemoteEntry) => {
      try {
        return await api.openRemoteAccessFile(
          peerId,
          entry.path,
          entry.name,
          true,
          entry.size,
          entry.modified,
        )
      } catch (err) {
        showToast(String(err))
        return null
      }
    },
    [showToast],
  )

  const listRemoteAccess = useCallback(
    (peerId: string, path: string, enter?: boolean) =>
      api.listRemoteAccess(peerId, path, enter),
    [],
  )

  const remoteAccessPreviewUrl = useCallback(
    (peerId: string, path: string) => api.remoteAccessPreviewUrl(peerId, path),
    [],
  )

  const downloadRemoteFile = useCallback(
    async (peerId: string, path: string, name?: string, open?: boolean) => {
      try {
        const saved = await api.downloadRemoteAccessFile(peerId, path, name, open)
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

  /** 下载所选：文件夹递归展开，每个文件各入一条下载任务 */
  const startRemoteSelectionDownload = useCallback(
    async (peerId: string, items: RemoteSelectionItem[]) => {
      if (items.length === 0) return 0
      try {
        return await api.startRemoteSelectionDownload(peerId, items)
      } catch (err) {
        showToast(String(err))
        return 0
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

  return {
    accessIncoming,
    remoteAccess,
    remoteClosed,
    sharedAccess,
    remoteDownloads,
    sharedDownloads,
    sharedActivity,
    revokePeerAccess,
    alertIncomingAccess,
    clearAccessAlert,
    handleAccessRequest,
    handleAccessRequestCancelled,
    handleAccessState,
    handleAccessShared,
    handleRemoteDownload,
    handleSharedDownload,
    handleSharedActivity,
    armAccessTimeout,
    startRemoteAccess,
    requestRemoteReselect,
    stopRemoteAccess,
    checkRemoteAccess,
    reconcileAccessState,
    clearRemoteClosed,
    respondAccessRequest,
    listRemoteAccess,
    openRemoteFile,
    remoteAccessPreviewUrl,
    downloadRemoteFile,
    downloadRemoteSelection,
    prepareRemoteDrag,
    startRemoteDownload,
    startRemoteSelectionDownload,
    pauseRemoteDownload,
    resumeRemoteDownload,
    cancelRemoteDownload,
    dismissRemoteDownload,
    pauseSharedDownload,
    resumeSharedDownload,
    cancelSharedDownload,
    dismissSharedDownload,
    disconnectSharedAccess,
  }
}
