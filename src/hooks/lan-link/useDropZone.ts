import { useCallback, useRef, useState, type MutableRefObject } from 'react'

import { t } from '../../i18n'
import type { DropRequest } from '../../types'
import { COMPOSER_DROP_ZONE } from './constants'
import { dropPeerAt, elementAt } from './dragUtils'

interface DropZoneDeps {
  showToast: (text: string) => void
  activeRef: MutableRefObject<string | null>
  sendFilesTo: (
    peerId: string,
    paths: string[],
    options?: { viaDrop?: boolean; relPaths?: string[] },
  ) => Promise<boolean>
  setDropRequest: (request: DropRequest | null) => void
}

/** 外部/原生文件拖拽落点判定与设备高亮 */
export function useDropZone({ showToast, activeRef, sendFilesTo, setDropRequest }: DropZoneDeps) {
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
        showToast(t('status.openChatFirst'))
        return
      }

      if (inComposer) {
        // 落在 composer / 输入框区域 → 生成预览图，不立即发送
        dropRequestIdRef.current += 1
        setDropRequest({ id: dropRequestIdRef.current, peerId, paths, relPaths })
      } else {
        // 外部文件落在消息窗口区域 → 直接发送
        void sendFilesTo(peerId, paths, { viaDrop: true, relPaths })
      }
    },
    [sendFilesTo, showToast, activeRef, setDropRequest],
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
    handleDragOver,
    handleNativeDragEnd,
    resetDragState,
  }
}
