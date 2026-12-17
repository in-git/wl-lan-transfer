import { useCallback, useRef, useState, type MutableRefObject } from 'react'

import { t } from '../../i18n'
import type { DropRequest } from '../../types'
import { COMPOSER_DROP_ZONE, DROP_BATCH_PREVIEW_THRESHOLD } from './constants'
import { dropPeerAt, elementAt } from './dragUtils'

interface DropZoneDeps {
  showToast: (text: string) => void
  activeRef: MutableRefObject<string | null>
  sendFilesTo: (
    peerId: string,
    paths: string[],
    options?: { viaDrop?: boolean; relPaths?: string[] },
  ) => Promise<boolean>
  openChat: (peerId: string) => void
  setDropRequest: (request: DropRequest | null) => void
  /** 拖入瞬间预建批量会话，让进度模态框在文件展开期间就显示 */
  beginBatch: (peerId: string, count: number) => string | null
  dropBatch: (sessionId: string) => void
}

/** 外部/原生文件拖拽落点判定与设备高亮 */
export function useDropZone({
  showToast,
  activeRef,
  sendFilesTo,
  openChat,
  setDropRequest,
  beginBatch,
  dropBatch,
}: DropZoneDeps) {
  const [dragOverComposer, setDragOverComposer] = useState(false)
  /** 外部/原生拖拽悬停的设备，用于侧边栏高亮 */
  const [dragOverPeerId, setDragOverPeerId] = useState<string | null>(null)
  /** 外部/原生拖拽悬停的设备分区，用于自动展开折叠列表 */
  const [dragOverSection, setDragOverSection] = useState<string | null>(null)
  /** 外部/原生拖拽是否仍停留在侧边栏内 */
  const [dragOverSidebar, setDragOverSidebar] = useState(false)

  const dropRequestIdRef = useRef(0)
  /** 当前是否为应用内发起的原生拖拽，避免在消息区松手时误发送 */
  const selfDragRef = useRef(false)
  /** 拖拽悬停的可接收设备，供松手时确定发送目标 */
  const dragOverPeerRef = useRef<string | null>(null)
  /** started 事件预建的会话，等 external-drop 到达后挂到 dropRequest 上复用 */
  const pendingSessionRef = useRef<{ sessionId: string; peerId: string } | null>(null)

  /** 放弃尚未被 dropRequest 接管的预建会话，避免模态框泄漏 */
  const dropPendingSession = useCallback(() => {
    const pending = pendingSessionRef.current
    if (!pending) return
    pendingSessionRef.current = null
    dropBatch(pending.sessionId)
  }, [dropBatch])

  const handleDrop = useCallback(
    (paths: string[], screenX: number, screenY: number, relPaths?: string[]) => {
      // 计算 drop 点相对于窗口底部的距离
      const windowBottom = window.screenY + window.innerHeight
      const distanceToBottom = windowBottom - screenY
      const inComposer = distanceToBottom <= COMPOSER_DROP_ZONE

      // 落在设备列表的设备上 → 直接发送给该设备（外部文件与应用内文件均支持）
      const dropPeerId =
        dragOverPeerRef.current ?? dropPeerAt(elementAt(screenX, screenY))
      if (dropPeerId) {
        dropPendingSession()
        // 拖到设备上：打开与该设备的聊天框，再发送文件
        openChat(dropPeerId)
        void sendFilesTo(dropPeerId, paths, { viaDrop: true, relPaths })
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
        showToast(t('status.openChatFirst'))
        return
      }

      if (inComposer) {
        // 落在 composer / 输入框区域 → 生成预览图，不立即发送
        const pending = pendingSessionRef.current
        pendingSessionRef.current = null
        const preSessionId =
          pending && pending.peerId === peerId ? pending.sessionId : undefined
        if (pending && !preSessionId) dropBatch(pending.sessionId)
        dropRequestIdRef.current += 1
        setDropRequest({ id: dropRequestIdRef.current, peerId, paths, relPaths, preSessionId })
      } else {
        // 外部文件落在消息窗口区域 → 直接发送
        dropPendingSession()
        void sendFilesTo(peerId, paths, { viaDrop: true, relPaths })
      }
    },
    [sendFilesTo, openChat, showToast, activeRef, setDropRequest, dropBatch, dropPendingSession],
  )

  /**
   * 拖入瞬间（后端仍在展开海量文件）预建批量会话，让进度模态框立刻出现。
   * 只处理落在输入框、且顶层项数已超过阈值的外部拖入；其余落点走原有逻辑。
   */
  const handleDropStarted = useCallback(
    (count: number, screenX: number, screenY: number) => {
      if (count <= DROP_BATCH_PREVIEW_THRESHOLD) return
      const windowBottom = window.screenY + window.innerHeight
      const inComposer = windowBottom - screenY <= COMPOSER_DROP_ZONE
      if (!inComposer) return
      if (dragOverPeerRef.current ?? dropPeerAt(elementAt(screenX, screenY))) return
      const peerId = activeRef.current
      if (!peerId) return
      dropPendingSession()
      const sessionId = beginBatch(peerId, count)
      if (sessionId) pendingSessionRef.current = { sessionId, peerId }
    },
    [activeRef, beginBatch, dropPendingSession],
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

  /** 拖拽结束后复位所有拖拽高亮状态 */
  const resetDragState = useCallback(() => {
    setDragOverComposer(false)
    setDragOverPeerId(null)
    setDragOverSection(null)
    setDragOverSidebar(false)
    dragOverPeerRef.current = null
  }, [])

  return {
    dragOverComposer,
    dragOverPeerId,
    dragOverSection,
    dragOverSidebar,
    selfDragRef,
    handleDrop,
    handleDropStarted,
    handleDragOver,
    handleNativeDragEnd,
    resetDragState,
  }
}
