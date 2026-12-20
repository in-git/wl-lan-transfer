import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'

import { getLang, t } from '../../i18n'
import { api } from '../../lib/api'
import { listenShared } from '../../lib/tauriEvents'
import { DROP_BATCH_PREVIEW_THRESHOLD } from '../../lib/constants'
import { dropPeerAt, elementAt, remoteDropTargetAt, type RemoteDropTarget } from '../../lib/dragUtils'
import type { DropRequest, DropRoute, RemoteUploadProgress } from '../../types'

/** 距窗口底部小于该距离视为输入框（composer）拖放区域 */
const COMPOSER_DROP_ZONE = 280

/** 词条存在用户本地库，新增 key 无法即时生效，这里内联保证大批量拖入一定有即时反馈 */
const dropReceivedText = (count: number) =>
  getLang() === 'zh-CN'
    ? `已接收 ${count} 个拖入项，打开聊天后即可发送`
    : `Received ${count} dropped item(s), open a chat to send`

/** 远程目录上传反馈：词条在用户本地库，新增 key 无法即时生效，故内联 */
const remoteUploadText = (uploaded: number, failed: number) =>
  getLang() === 'zh-CN'
    ? `已上传到远端目录 ${uploaded} 个文件${failed ? `，失败 ${failed} 个` : ''}`
    : `Uploaded ${uploaded} file(s) to remote folder${failed ? `, ${failed} failed` : ''}`

interface DropZoneDeps {
  showToast: (text: string) => void
  activeRef: MutableRefObject<string | null>
  sendFilesTo: (
    peerId: string,
    paths: string[],
    options?: { viaDrop?: boolean; relPaths?: string[]; existingSessionId?: string },
  ) => Promise<boolean>
  /** bulk 大批次直发：路径留在后端，只传 token 与数量 */
  sendDropBatch: (
    peerId: string,
    token: string,
    count: number,
    existingSessionId?: string,
  ) => Promise<boolean>
  openChat: (peerId: string) => void
  setDropRequest: (request: DropRequest | null) => void
  /** 拖入瞬间预建批量会话，让进度模态框在文件展开期间就显示 */
  beginBatch: (peerId: string, count: number) => string | null
  /** 用真实展开数量与阶段进度修正预建会话 */
  updateBatchSession: (
    sessionId: string,
    total: number,
    totalBytes: number,
    prepared?: number,
    preparedBytes?: number,
  ) => void
  dropBatch: (sessionId: string) => void
}

/** 外部/原生文件拖拽落点判定与设备高亮 */
export function useDropZone({
  showToast,
  activeRef,
  sendFilesTo,
  sendDropBatch,
  openChat,
  setDropRequest,
  beginBatch,
  updateBatchSession,
  dropBatch,
}: DropZoneDeps) {
  const [dragOverComposer, setDragOverComposer] = useState(false)
  /** 外部/原生拖拽悬停在远程文件模块上 */
  const [dragOverRemote, setDragOverRemote] = useState(false)
  /** 外部/原生拖拽悬停的设备，用于侧边栏高亮 */
  const [dragOverPeerId, setDragOverPeerId] = useState<string | null>(null)
  /** 外部/原生拖拽悬停的设备分区，用于自动展开折叠列表 */
  const [dragOverSection, setDragOverSection] = useState<string | null>(null)
  /** 外部/原生拖拽是否仍停留在侧边栏内 */
  const [dragOverSidebar, setDragOverSidebar] = useState(false)
  /** 拖入远端目录上传成功后的刷新信号，供远程文件模块刷新当前目录 */
  const [remoteUpload, setRemoteUpload] = useState<{
    peerId: string
    path: string
    seq: number
  } | null>(null)
  const remoteUploadSeqRef = useRef(0)
  const notifyRemoteUploaded = useCallback((peerId: string, path: string) => {
    remoteUploadSeqRef.current += 1
    setRemoteUpload({ peerId, path, seq: remoteUploadSeqRef.current })
  }, [])
  /** 远端目录上传进度，供远程文件模块底部展示 */
  const [remoteUploadProgress, setRemoteUploadProgress] =
    useState<RemoteUploadProgress | null>(null)
  useEffect(() => {
    let stop: (() => void) | undefined
    void listenShared<RemoteUploadProgress>('remote-upload-progress', ({ payload }) => {
      setRemoteUploadProgress(payload)
    }).then((unlisten) => {
      stop = unlisten
    })
    return () => stop?.()
  }, [])

  const dropRequestIdRef = useRef(0)
  /** 当前是否为应用内发起的原生拖拽，避免在消息区松手时误发送 */
  const selfDragRef = useRef(false)
  /** 拖拽悬停的可接收设备，供松手时确定发送目标 */
  const dragOverPeerRef = useRef<string | null>(null)
  /** 松手瞬间锁定的落点设备：token 分片拉取是异步的，期间拖拽高亮会被复位，落点不能跟着丢 */
  const dropTargetPeerRef = useRef<string | null>(null)
  /** 远程文件模块落点：正在浏览的设备与目录，异步分片拉取期间保持锁定 */
  const dropRemoteRef = useRef<RemoteDropTarget | null>(null)
  /** started 事件预建的会话，等 external-drop 到达后挂到 dropRequest 上复用 */
  const pendingSessionRef = useRef<{ sessionId: string; peerId: string } | null>(null)
  /** started 阶段已提示过无目标会话，drop 到达时不再重复提示 */
  const notifiedNoPeerRef = useRef(false)

  /** 放弃尚未被 dropRequest 接管的预建会话，避免模态框泄漏 */
  const dropPendingSession = useCallback(() => {
    const pending = pendingSessionRef.current
    if (!pending) return
    pendingSessionRef.current = null
    dropBatch(pending.sessionId)
  }, [dropBatch])

  /** 直接发送落点复用 started 阶段预建的会话，避免展开完成后重复弹窗 */
  const sendDirect = useCallback(
    (peerId: string, paths: string[], relPaths?: string[]) => {
      const pending = pendingSessionRef.current
      pendingSessionRef.current = null
      const sessionId = pending?.peerId === peerId ? pending.sessionId : undefined
      if (pending && !sessionId) dropBatch(pending.sessionId)
      void sendFilesTo(peerId, paths, {
        viaDrop: true,
        relPaths,
        existingSessionId: sessionId,
      })
    },
    [sendFilesTo, dropBatch],
  )

  const handleDrop = useCallback(
    (
      paths: string[],
      screenX: number,
      screenY: number,
      relPaths?: string[],
      expandedCount = 0,
      route?: DropRoute,
    ) => {
      const realCount = expandedCount > 0 ? expandedCount : paths.length
      // 桌面拖拽面板落点：命中设备则发送到该设备，未命中设备沿用当前会话
      if (route?.surface === 'panel') {
        dropTargetPeerRef.current = null
        dropRemoteRef.current = null
        const pending = pendingSessionRef.current
        if (pending && realCount > 0) {
          updateBatchSession(pending.sessionId, realCount, 0, paths.length, 0)
        }
        const peerId = route.peerId ?? activeRef.current
        if (!peerId) {
          dropPendingSession()
          showToast(t('status.openChatFirst'))
          return
        }
        openChat(peerId)
        if (pending && pending.peerId === peerId) {
          pendingSessionRef.current = null
          dropRequestIdRef.current += 1
          setDropRequest({
            id: dropRequestIdRef.current,
            peerId,
            paths,
            relPaths,
            preSessionId: pending.sessionId,
          })
        } else {
          sendDirect(peerId, paths, relPaths)
        }
        return
      }

      // 计算 drop 点相对于窗口底部的距离
      const windowBottom = window.screenY + window.innerHeight
      const distanceToBottom = windowBottom - screenY
      const inComposer = distanceToBottom <= COMPOSER_DROP_ZONE

      // 应用内拖拽不经过外部 drag-over，缓存里若有上次外部拖入的残留应当忽略
      if (selfDragRef.current) dropTargetPeerRef.current = null

      // 展开结果已经拿到真实数量：预建会话立刻从顶层项数修正，不再停在 0/1
      const pending = pendingSessionRef.current
      if (pending && realCount > 0) {
        updateBatchSession(pending.sessionId, realCount, 0, paths.length, 0)
      }

      // 落在设备列表的设备上 → 直接发送给该设备（外部文件与应用内文件均支持）
      const dropPeerId =
        dropTargetPeerRef.current ??
        dragOverPeerRef.current ??
        dropPeerAt(elementAt(screenX, screenY))
      const remoteTarget = dropRemoteRef.current
      dropTargetPeerRef.current = null
      dropRemoteRef.current = null
      if (dropPeerId) {
        // 拖到设备上：打开与该设备的聊天框，再发送文件
        openChat(dropPeerId)
        if (pending && pending.peerId === dropPeerId) {
          // 大批量复用预建会话时交给输入框统一扫一次元信息，避免后续重复全量 inspect
          pendingSessionRef.current = null
          dropRequestIdRef.current += 1
          setDropRequest({
            id: dropRequestIdRef.current,
            peerId: dropPeerId,
            paths,
            relPaths,
            preSessionId: pending.sessionId,
          })
        } else {
          // 目标设备变化时由 sendDirect 统一放弃旧会话并新建，调用方不要提前删除
          sendDirect(dropPeerId, paths, relPaths)
        }
        return
      }

      // 落在远程文件模块 → 写入该模块正在浏览的远端目录，保持当前页面
      if (remoteTarget && !selfDragRef.current) {
        // 大批量拖入在 started 阶段预建了聊天会话，远端目录上传不需要它
        if (pending) dropBatch(pending.sessionId)
        pendingSessionRef.current = null
        void api
          .uploadRemoteAccessFiles(remoteTarget.peerId, remoteTarget.path, paths)
          .then((result) => {
            showToast(remoteUploadText(result.uploaded, result.failed.length))
            if (result.uploaded > 0) {
              notifyRemoteUploaded(remoteTarget.peerId, remoteTarget.path)
            }
          })
          .catch(() => showToast(remoteUploadText(0, paths.length)))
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
        dropPendingSession()
        if (!notifiedNoPeerRef.current) showToast(t('status.openChatFirst'))
        notifiedNoPeerRef.current = false
        return
      }

      if (inComposer) {
        // 落在 composer / 输入框区域 → 生成预览图，不立即发送
        pendingSessionRef.current = null
        const preSessionId = pending && pending.peerId === peerId ? pending.sessionId : undefined
        if (pending && !preSessionId) dropBatch(pending.sessionId)
        dropRequestIdRef.current += 1
        setDropRequest({ id: dropRequestIdRef.current, peerId, paths, relPaths, preSessionId })
      } else {
        // 外部文件落在消息窗口区域 → 直接发送，会话移交由 sendDirect 统一处理
        sendDirect(peerId, paths, relPaths)
      }
    },
    [
      openChat,
      showToast,
      activeRef,
      setDropRequest,
      dropBatch,
      dropPendingSession,
      sendDirect,
      updateBatchSession,
      notifyRemoteUploaded,
    ],
  )

  /**
   * bulk 大批次落点处理：与 handleDrop 相同的落点 / 设备判定，
   * 但路径留在后端直接建批；无目标设备时丢弃暂存路径。
   */
  const handleBulkDrop = useCallback(
    (token: string, count: number, screenX: number, screenY: number, route?: DropRoute) => {
      if (route?.surface === 'panel') {
        dropTargetPeerRef.current = null
        dropRemoteRef.current = null
        const pending = pendingSessionRef.current
        pendingSessionRef.current = null
        if (pending && count > 0) updateBatchSession(pending.sessionId, count, 0)
        const peerId = route.peerId ?? activeRef.current
        if (!peerId) {
          if (pending) dropBatch(pending.sessionId)
          showToast(t('status.openChatFirst'))
          void api.discardDropBatch(token).catch(() => {})
          return
        }
        openChat(peerId)
        const sessionId = pending?.peerId === peerId ? pending.sessionId : undefined
        if (pending && !sessionId) dropBatch(pending.sessionId)
        void sendDropBatch(peerId, token, count, sessionId)
        return
      }
      if (selfDragRef.current) dropTargetPeerRef.current = null
      const dropPeerId =
        dropTargetPeerRef.current ??
        dragOverPeerRef.current ??
        dropPeerAt(elementAt(screenX, screenY))
      dropTargetPeerRef.current = null
      const pending = pendingSessionRef.current
      pendingSessionRef.current = null
      if (pending && count > 0) updateBatchSession(pending.sessionId, count, 0)
      if (dropPeerId) {
        openChat(dropPeerId)
        const sessionId = pending?.peerId === dropPeerId ? pending.sessionId : undefined
        if (pending && !sessionId) dropBatch(pending.sessionId)
        void sendDropBatch(dropPeerId, token, count, sessionId)
        return
      }
      const remoteTarget = dropRemoteRef.current
      dropRemoteRef.current = null
      if (remoteTarget && !selfDragRef.current) {
        if (pending) dropBatch(pending.sessionId)
        void api
          .uploadRemoteAccessDropBatch(remoteTarget.peerId, remoteTarget.path, token)
          .then((result) => {
            showToast(remoteUploadText(result.uploaded, result.failed.length))
            if (result.uploaded > 0) {
              notifyRemoteUploaded(remoteTarget.peerId, remoteTarget.path)
            }
          })
          .catch(() => showToast(remoteUploadText(0, count)))
        return
      }
      if (selfDragRef.current) {
        void api.discardDropBatch(token).catch(() => {})
        return
      }
      const peerId = activeRef.current
      if (!peerId) {
        if (pending) dropBatch(pending.sessionId)
        if (!notifiedNoPeerRef.current) showToast(dropReceivedText(count))
        notifiedNoPeerRef.current = false
        void api.discardDropBatch(token).catch(() => {})
        return
      }
      // 落在输入框或消息区都直接发送（与现有 >50 文件弹全屏进度一致）
      const sessionId = pending?.peerId === peerId ? pending.sessionId : undefined
      if (pending && !sessionId) dropBatch(pending.sessionId)
      void sendDropBatch(peerId, token, count, sessionId)
    },
    [activeRef, dropBatch, openChat, sendDropBatch, showToast, updateBatchSession, notifyRemoteUploaded],
  )

  /**
   * 拖入瞬间（后端仍在展开海量文件）预建批量会话，让进度模态框立刻出现。
   * 顶层项少但含文件夹时展开后仍可能几十万个文件，同样预建；
   * 所有落点都预建，直接发送的落点由 sendDirect 复用同一会话。
   */
  const handleDropStarted = useCallback(
    (count: number, hasDir: boolean, screenX: number, screenY: number, route?: DropRoute) => {
      if (count <= DROP_BATCH_PREVIEW_THRESHOLD && !hasDir) return
      if (route?.surface === 'panel') {
        const peerId = route.peerId ?? activeRef.current
        if (!peerId) return
        dropPendingSession()
        const sessionId = beginBatch(peerId, count)
        if (sessionId) pendingSessionRef.current = { sessionId, peerId }
        return
      }
      // 远端目录上传没有聊天进度会话，不预建批量模态框
      if (dropRemoteRef.current || remoteDropTargetAt(elementAt(screenX, screenY))) return
      const dropPeerId =
        dropTargetPeerRef.current ??
        dragOverPeerRef.current ??
        dropPeerAt(elementAt(screenX, screenY))
      const peerId = dropPeerId ?? activeRef.current
      if (!peerId) {
        // 没有目标会话也要立刻反馈，否则用户不知道拖入是否被接收
        notifiedNoPeerRef.current = true
        showToast(dropReceivedText(count))
        return
      }
      dropPendingSession()
      const sessionId = beginBatch(peerId, count)
      if (sessionId) pendingSessionRef.current = { sessionId, peerId }
    },
    [activeRef, beginBatch, dropPendingSession, showToast],
  )

  const handleDragOver = useCallback((screenX: number, screenY: number) => {
    const windowBottom = window.screenY + window.innerHeight
    setDragOverComposer(windowBottom - screenY <= COMPOSER_DROP_ZONE)
    const element = elementAt(screenX, screenY)
    const peerId = dropPeerAt(element)
    const remoteTarget = remoteDropTargetAt(element)
    dragOverPeerRef.current = peerId
    dropTargetPeerRef.current = peerId
    dropRemoteRef.current = remoteTarget
    setDragOverPeerId(peerId)
    setDragOverRemote(Boolean(remoteTarget))
    setDragOverSection(
      element?.closest<HTMLElement>('[data-drag-section]')?.dataset.dragSection ?? null,
    )
    setDragOverSidebar(Boolean(element?.closest('.sidebar')))
  }, [])

  const handleNativeDragEnd = useCallback(() => {
    selfDragRef.current = false
    dropTargetPeerRef.current = null
    dropRemoteRef.current = null
  }, [])

  /** 拖拽结束后复位所有拖拽高亮状态 */
  const resetDragState = useCallback(() => {
    setDragOverComposer(false)
    setDragOverRemote(false)
    setDragOverPeerId(null)
    setDragOverSection(null)
    setDragOverSidebar(false)
    dragOverPeerRef.current = null
  }, [])

  return {
    dragOverComposer,
    dragOverRemote,
    dragOverPeerId,
    dragOverSection,
    dragOverSidebar,
    selfDragRef,
    remoteUpload,
    remoteUploadProgress,
    handleDrop,
    handleDropStarted,
    handleBulkDrop,
    handleDragOver,
    handleNativeDragEnd,
    resetDragState,
  }
}
