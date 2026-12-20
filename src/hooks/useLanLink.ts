import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { t } from '../i18n'
import { api } from '../lib/api'
import { buildOfflineConversations, resolveActivePeer } from '../lib/conversations'
import { loadDeviceAliases, saveDeviceAliases } from '../lib/deviceAliases'
import { isShadowPeer } from '../lib/shadowPeers'
import type {
  ChatMessage,
  DropRequest,
  Peer,
  PeerCancelReceiveEvent,
  PeerRecallEvent,
  SelfInfo,
} from '../types'
import { useBootstrap } from './lan-link/useBootstrap'
import { useChatMessages } from './lan-link/useChatMessages'
import { useDropZone } from './lan-link/useDropZone'
import { useFileActions } from './lan-link/useFileActions'
import { useNotes } from './lan-link/useNotes'
import { useRemoteAccess } from './lan-link/useRemoteAccess'
import { useSending } from './lan-link/useSending'
import { useShadowDevices } from './lan-link/useShadowDevices'
import { useSystemNotices } from './lan-link/useSystemNotices'
import { useTrust } from './lan-link/useTrust'
import { useLanEvents } from './useLanEvents'
import { useToast } from './useToast'
import { useTrashCleanupQueue } from './lan-link/useTrashCleanupQueue'

/** 管理 LanLink 的会话状态、后端事件与发送操作（编排层） */
export function useLanLink() {
  const { toast, showToast } = useToast()

  // —— 应用外壳状态 ——
  const [self, setSelf] = useState<SelfInfo | null>(null)
  const [peers, setPeers] = useState<Peer[]>([])
  const [aliases, setAliases] = useState<Record<string, string>>(loadDeviceAliases)
  const [prefill, setPrefill] = useState('')
  const [prefillDownloadDir, setPrefillDownloadDir] = useState('')
  const [configReady, setConfigReady] = useState(false)
  const [starting, setStarting] = useState(false)
  const [dropRequest, setDropRequest] = useState<DropRequest | null>(null)

  const peersRef = useRef<Peer[]>([])
  const autoStarted = useRef(false)
  const startingRef = useRef(false)

  useEffect(() => {
    peersRef.current = peers
  }, [peers])

  /** 设备列表统一入口：快照内容不变时不触发重渲染（轮询兜底会产生大量相同数据） */
  const peersJsonRef = useRef('')
  const applyPeers = useCallback((list: Peer[]) => {
    const json = JSON.stringify(list)
    if (json === peersJsonRef.current) return
    peersJsonRef.current = json
    setPeers(list)
  }, [])

  // 轮询兜底：后端 peers-updated 只在变化时发一次，错过就无法自愈；
  // 定时从内存表拉快照，保证设备上/下线最多延迟一个周期也能反映到界面
  useEffect(() => {
    const timer = window.setInterval(() => {
      api.getPeers().then(applyPeers).catch(() => {})
    }, 5000)
    return () => window.clearInterval(timer)
  }, [applyPeers])

  // —— 领域子模块 ——
  const notices = useSystemNotices()
  const messages = useChatMessages({
    showToast,
    clearNotices: notices.clearNotices,
    setDropRequest,
  })
  const shadow = useShadowDevices({
    aliases,
    activeRef: messages.activeRef,
    upsertMessage: messages.upsertMessage,
    closeChat: messages.closeChat,
  })
  const remote = useRemoteAccess({
    showToast,
    pushSystemNotice: notices.pushSystemNotice,
    peersRef,
  })

  /** 事件监听器就绪后立即对账一次，消除启动竞态窗口 */
  const handleEventsReady = useCallback(() => {
    api.getPeers().then(applyPeers).catch(() => {})
    void remote.reconcileAccessState()
  }, [applyPeers, remote.reconcileAccessState])
  const trust = useTrust({
    showToast,
    peersRef,
    byPeerRef: messages.byPeerRef,
    revokePeerAccess: remote.revokePeerAccess,
  })
  const notes = useNotes({
    showToast,
    chatMessages: messages.chatMessages,
    byPeer: messages.byPeer,
    favoriteFiles: messages.favoriteFiles,
    setFavoriteFiles: messages.setFavoriteFiles,
    setBatchFavorites: messages.setBatchFavorites,
    setFavoriteBatchIds: messages.setFavoriteBatchIds,
    refreshSummary: messages.refreshSummary,
    upsertMessage: messages.upsertMessage,
    loadFavoriteFiles: messages.loadFavoriteFiles,
  })
  const sending = useSending({
    showToast,
    peersRef,
    activeRef: messages.activeRef,
    byPeerRef: messages.byPeerRef,
    upsertMessage: messages.upsertMessage,
    upsertSnapshot: messages.upsertSnapshot,
    upsertSnapshots: messages.upsertSnapshots,
    applyBatchSummary: messages.applyBatchSummary,
    appendShadowMessage: shadow.appendShadowMessage,
    shadowName: shadow.shadowName,
    dismissBatch: messages.dismissBatch,
    trustLevelOf: trust.trustLevelOf,
    setTrustedPeers: trust.setTrustedPeers,
    trustedRef: trust.trustedRef,
  })
  const dropZone = useDropZone({
    showToast,
    activeRef: messages.activeRef,
    sendFilesTo: sending.sendFilesTo,
    sendDropBatch: sending.sendDropBatch,
    openChat: messages.openChat,
    setDropRequest,
    beginBatch: sending.beginBatchSession,
    updateBatchSession: sending.updateBatchSession,
    dropBatch: sending.dropBatchSession,
  })
  const fileActions = useFileActions({
    showToast,
    handleRemoved: messages.handleRemoved,
    dismissBatch: messages.dismissBatch,
    selfDragRef: dropZone.selfDragRef,
  })
  const bootstrap = useBootstrap({
    showToast,
    self,
    setSelf,
    setPeers: applyPeers,
    setByPeer: messages.setByPeer,
    setSummary: messages.setSummary,
    setTrustedPeers: trust.setTrustedPeers,
    trustedRef: trust.trustedRef,
    setPrefill,
    setPrefillDownloadDir,
    setConfigReady,
    startingRef,
    autoStarted,
    setStarting,
  })

  // —— 后端事件订阅 ——
  /** 整批撤回会逐条通知，按批次只提示一次 */
  const recalledBatches = useRef(new Set<string>())
  const handlePeerRecall = useCallback(
    (event: PeerRecallEvent) => {
      const name = event.peerName || event.peerId
      if (event.batchId) {
        if (recalledBatches.current.has(event.batchId)) return
        recalledBatches.current.add(event.batchId)
        const batch = event.batchName?.trim()
        notices.pushSystemNotice(
          event.peerId,
          batch
            ? t('status.peerRecallBatchNotice', { name, batch })
            : t('status.peerRecallBatchUnnamedNotice', { name }),
        )
        return
      }
      if (event.kind === 'file') {
        notices.pushSystemNotice(
          event.peerId,
          t('status.peerRecallFileNotice', {
            name,
            file: event.fileName?.trim() || t('chat.unnamedFile'),
          }),
        )
        return
      }
      notices.pushSystemNotice(event.peerId, t('status.peerRecallNotice', { name }))
    },
    [notices.pushSystemNotice],
  )
  const handlePeerCancelReceive = useCallback(
    (event: PeerCancelReceiveEvent) => {
      const name = event.peerName || event.peerId
      if (event.batchId && event.count > 1) {
        notices.pushSystemNotice(
          event.peerId,
          t('status.peerCancelReceiveBatchNotice', { name, count: event.count }),
        )
        return
      }
      notices.pushSystemNotice(
        event.peerId,
        t('status.peerCancelReceiveNotice', {
          name,
          file: event.fileName?.trim() || t('chat.unnamedFile'),
        }),
      )
    },
    [notices.pushSystemNotice],
  )

  const trashCleanup = useTrashCleanupQueue(showToast)

  const dragging = useLanEvents({
    onPeers: applyPeers,
    onMessage: messages.handleIncoming,
    onMessages: messages.handleIncomingBatch,
    onRemoved: messages.handleRemoved,
    onRemovedMany: messages.handleRemovedMany,
    onBatchRemoved: messages.handleBatchRemoved,
    onBatchRetrying: messages.handleBatchRetrying,
    onBatchSummary: messages.applyBatchSummary,
    onCleared: messages.handleCleared,
    onTransfer: messages.handleTransfer,
    onTransfers: messages.handleTransfers,
    onNotice: showToast,
    onPeerRecall: handlePeerRecall,
    onPeerCancelReceive: handlePeerCancelReceive,
    onTrustRequest: trust.handleTrustRequest,
    onTrustResult: trust.handleTrustResult,
    onTrustCancel: trust.handleTrustCancel,
    onTrustRevoked: trust.handleTrustRevoked,
    onAccessRequest: remote.handleAccessRequest,
    onAccessRequestCancelled: remote.handleAccessRequestCancelled,
    onAccessState: remote.handleAccessState,
    onAccessShared: remote.handleAccessShared,
    onRemoteDownload: remote.handleRemoteDownload,
    onSharedDownload: remote.handleSharedDownload,
    onSharedActivity: remote.handleSharedActivity,
    onDrop: dropZone.handleDrop,
    onDropStarted: dropZone.handleDropStarted,
    onBulkDrop: dropZone.handleBulkDrop,
    onDropProgress: sending.handleDropProgress,
    onUploadPrepare: sending.handleUploadPrepare,
    onDragOver: dropZone.handleDragOver,
    onNativeDragEnd: dropZone.handleNativeDragEnd,
    onEventsReady: handleEventsReady,
  })

  useEffect(() => {
    if (!dragging) dropZone.resetDragState()
  }, [dragging, dropZone.resetDragState])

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

  /** 重传失败文件：发送方直接重发，接收方请求对方重发 */
  const retryFile = useCallback(
    async (file: ChatMessage) => {
      if (file.direction === 'out') await sending.retrySend(file.id)
      else await sending.retryReceive(file.id)
      void messages.loadFavoriteFiles()
    },
    [sending.retrySend, sending.retryReceive, messages.loadFavoriteFiles],
  )

  /** 扫描文件状态，刷新可能卡住的传输记录 */
  const scanFileStatuses = useCallback(async () => {
    await messages.scanFileStatuses()
    void messages.loadFavoriteFiles()
  }, [messages.scanFileStatuses, messages.loadFavoriteFiles])

  /**
   * 打开收藏视图时才加载列表与便签。
   * 启动阶段只拉计数；旧收藏到便签的迁移也推迟到第一次打开时执行。
   */
  const ensureFavoritesLoaded = useCallback(async () => {
    messages.setFavoritesVisible(true)
    try {
      const favorites = await messages.collectFavoriteFiles()
      messages.setFavoriteFiles(favorites)
      await messages.loadBatchFavorites()
      const stored = await api.getNotes()
      notes.setNotes(await notes.migrateFavoriteNotes(favorites, stored))
      const summary = await api.getAppSummary()
      messages.setSummary(summary)
      // 只有存在中断/卡住的传输时才做全库扫描，避免每次进收藏页都扫一遍
      if (summary.staleTransfers > 0) void messages.scanFileStatuses()
    } catch (err) {
      showToast(String(err))
    }
  }, [
    messages.collectFavoriteFiles,
    messages.loadBatchFavorites,
    messages.scanFileStatuses,
    messages.setFavoriteFiles,
    messages.setFavoritesVisible,
    messages.setSummary,
    notes.migrateFavoriteNotes,
    notes.setNotes,
    showToast,
  ])

  // —— 展示数据（应用本机别名，仅影响界面显示） ——
  const displayPeers = useMemo(
    () => peers.map((peer) => (aliases[peer.id] ? { ...peer, nickname: aliases[peer.id] } : peer)),
    [peers, aliases],
  )

  const displayTrustedPeers = useMemo(
    () =>
      trust.trustedPeers.map((peer) =>
        aliases[peer.id] ? { ...peer, nickname: aliases[peer.id] } : peer,
      ),
    [trust.trustedPeers, aliases],
  )

  const displayChatMessages = useMemo(
    () =>
      messages.chatMessages.map((message) =>
        aliases[message.peerId] ? { ...message, peerName: aliases[message.peerId] } : message,
      ),
    [messages.chatMessages, aliases],
  )

  const displayFavoriteFiles = useMemo(
    () =>
      messages.favoriteFiles.map((message) =>
        aliases[message.peerId] ? { ...message, peerName: aliases[message.peerId] } : message,
      ),
    [messages.favoriteFiles, aliases],
  )

  const displaySharedAccess = useMemo(() => {
    const result: Record<string, { peerName: string; roots: string[] }> = {}
    Object.entries(remote.sharedAccess).forEach(([id, info]) => {
      result[id] = aliases[id] ? { ...info, peerName: aliases[id] } : info
    })
    return result
  }, [remote.sharedAccess, aliases])

  const offline = useMemo(
    () =>
      buildOfflineConversations(peers, messages.byPeer).map((item) =>
        aliases[item.id] ? { ...item, name: aliases[item.id] } : item,
      ),
    [peers, messages.byPeer, aliases],
  )

  const activePeer = useMemo(() => {
    const activePeerId = messages.activePeerId
    if (activePeerId && isShadowPeer(activePeerId)) {
      const shadowPeer = shadow.shadowPeers.find((item) => item.id === activePeerId)
      if (!shadowPeer) return null
      return {
        id: shadowPeer.id,
        name: aliases[shadowPeer.id] ?? shadowPeer.name,
        ip: '',
        port: 0,
        online: true,
      }
    }
    const resolved = resolveActivePeer(activePeerId, peers, messages.byPeer, trust.trustedPeers)
    if (!resolved) return null
    return aliases[resolved.id] ? { ...resolved, name: aliases[resolved.id] } : resolved
  }, [
    messages.activePeerId,
    peers,
    messages.byPeer,
    trust.trustedPeers,
    aliases,
    shadow.shadowPeers,
  ])

  return {
    self,
    peers: displayPeers,
    byPeer: messages.byPeer,
    chatMessages: displayChatMessages,
    hasMore: messages.hasMore,
    loadingMore: messages.loadingMore,
    loadFailed: messages.loadFailed,
    loadMoreMessages: messages.loadMoreMessages,
    favoriteFiles: displayFavoriteFiles,
    batchFavorites: messages.batchFavorites,
    favoriteBatchIds: messages.favoriteBatchIds,
    loadFavoriteFiles: messages.loadFavoriteFiles,
    loadBatchFavorites: messages.loadBatchFavorites,
    toggleFavorite: notes.toggleFavorite,
    toggleBatchFavorite: notes.toggleBatchFavorite,
    unfavoriteBatches: notes.unfavoriteBatches,
    toggleFilesFavorite: notes.toggleFilesFavorite,
    unfavoriteMessages: notes.unfavoriteMany,
    notes: notes.notes,
    createNote: notes.createNote,
    updateNote: notes.updateNote,
    deleteNote: notes.deleteNote,
    changeNoteColor: notes.changeNoteColor,
    reorderNotes: notes.reorderNotes,
    trustedPeers: displayTrustedPeers,
    aliases,
    setDeviceAlias,
    shadowPeers: shadow.shadowPeers,
    createShadowDevice: shadow.createShadowDevice,
    deleteShadowDevice: shadow.deleteShadowDevice,
    reorderShadowDevice: shadow.reorderShadowDevice,
    toggleShadowPin: shadow.toggleShadowPin,
    setTrustLevel: trust.setTrustLevel,
    fileSendConfirm: sending.fileSendConfirm,
    resolveFileSendConfirm: sending.resolveFileSendConfirm,
    batchSessions: sending.batchSessions,
    uploadQueue: sending.uploadQueue,
    cancelBatchSend: sending.cancelBatchSend,
    closeBatchSend: sending.closeBatchSend,
    openBatchProgress: sending.openBatchProgress,
    executableOpen: fileActions.executableOpen,
    resolveExecutableOpen: fileActions.resolveExecutableOpen,
    trustPairing: trust.trustPairing,
    trustIncoming: trust.trustIncoming,
    startAbsoluteTrust: trust.startAbsoluteTrust,
    cancelAbsoluteTrust: trust.cancelAbsoluteTrust,
    closeAbsoluteTrust: trust.closeAbsoluteTrust,
    respondTrustRequest: trust.respondTrustRequest,
    trustLevelOf: trust.trustLevelOf,
    accessIncoming: remote.accessIncoming,
    remoteAccess: remote.remoteAccess,
    remoteClosed: remote.remoteClosed,
    clearRemoteClosed: remote.clearRemoteClosed,
    systemNotices: notices.systemNotices,
    startRemoteAccess: remote.startRemoteAccess,
    requestRemoteReselect: remote.requestRemoteReselect,
    stopRemoteAccess: remote.stopRemoteAccess,
    checkRemoteAccess: remote.checkRemoteAccess,
    respondAccessRequest: remote.respondAccessRequest,
    listRemoteAccess: remote.listRemoteAccess,
    openRemoteFile: remote.openRemoteFile,
    remoteAccessPreviewUrl: remote.remoteAccessPreviewUrl,
    downloadRemoteFile: remote.downloadRemoteFile,
    downloadRemoteSelection: remote.downloadRemoteSelection,
    prepareRemoteDrag: remote.prepareRemoteDrag,
    startRemoteDownload: remote.startRemoteDownload,
    startRemoteSelectionDownload: remote.startRemoteSelectionDownload,
    pauseRemoteDownload: remote.pauseRemoteDownload,
    resumeRemoteDownload: remote.resumeRemoteDownload,
    cancelRemoteDownload: remote.cancelRemoteDownload,
    dismissRemoteDownload: remote.dismissRemoteDownload,
    remoteDownloads: remote.remoteDownloads,
    sharedDownloads: remote.sharedDownloads,
    sharedActivity: remote.sharedActivity,
    pauseSharedDownload: remote.pauseSharedDownload,
    resumeSharedDownload: remote.resumeSharedDownload,
    cancelSharedDownload: remote.cancelSharedDownload,
    dismissSharedDownload: remote.dismissSharedDownload,
    sharedAccess: displaySharedAccess,
    disconnectSharedAccess: remote.disconnectSharedAccess,
    activePeerId: messages.activePeerId,
    batchFiles: messages.batchFiles,
    unread: messages.unread,
    prefill,
    starting,
    dragging,
    dragOverComposer: dropZone.dragOverComposer,
    dragOverRemote: dropZone.dragOverRemote,
    dragOverPeerId: dropZone.dragOverPeerId,
    dragOverSection: dropZone.dragOverSection,
    dragOverSidebar: dropZone.dragOverSidebar,
    remoteUpload: dropZone.remoteUpload,
    remoteUploadProgress: dropZone.remoteUploadProgress,
    dropRequest,
    toast,
    showToast,
    trashCleanupTasks: trashCleanup.tasks,
    cancelTrashCleanup: trashCleanup.cancel,
    offline,
    activePeer,
    start: bootstrap.start,
    openChat: messages.openChat,
    closeChat: messages.closeChat,
    refreshPeers: bootstrap.refreshPeers,
    sendText: sending.sendText,
    sendFilesTo: sending.sendFilesTo,
    beginBatchSession: sending.beginBatchSession,
    updateBatchSession: sending.updateBatchSession,
    dropBatchSession: sending.dropBatchSession,
    sendMessagesTo: sending.sendMessagesTo,
    retrySend: sending.retrySend,
    retryFile,
    scanFileStatuses,
    summary: messages.summary,
    refreshSummary: messages.refreshSummary,
    ensureFavoritesLoaded,
    setFavoritesVisible: messages.setFavoritesVisible,
    openFile: fileActions.openFile,
    revealFile: fileActions.revealFile,
    openFolder: fileActions.openFolder,
    openDownloadDir: bootstrap.openDownloadDir,
    openPeerFolder: bootstrap.openPeerFolder,
    setDownloadDir: bootstrap.setDownloadDir,
    setNickname: bootstrap.setNickname,
    resetApp: bootstrap.resetApp,
    deleteMessage: messages.deleteMessage,
    deleteMessages: messages.deleteMessages,
    deleteBatch: messages.deleteBatch,
    deletingIds: messages.deletingIds,
    deletingBatchIds: messages.deletingBatchIds,
    clearMessages: messages.clearMessages,
    deleteOfflineConversation: messages.deleteOfflineConversation,
    downloadFile: fileActions.downloadFile,
    saveAs: fileActions.saveAs,
    copyImage: fileActions.copyImage,
    startNativeDrag: fileActions.startNativeDrag,
    cancelReceive: fileActions.cancelReceive,
    setSendPaused: fileActions.setSendPaused,
    setReceivePaused: fileActions.setReceivePaused,
    setReceiveBatchPaused: fileActions.setReceiveBatchPaused,
    cancelReceiveBatch: fileActions.cancelReceiveBatch,
    setSendBatchPaused: fileActions.setSendBatchPaused,
    cancelSendBatch: fileActions.cancelSendBatch,
    retryBatch: fileActions.retryBatch,
    retryBatchFile: fileActions.retryBatchFile,
    openUrl: fileActions.openUrl,
    prefillDownloadDir,
    configReady,
  }
}
