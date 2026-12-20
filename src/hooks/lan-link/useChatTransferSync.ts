import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'

import type { ChatMessage, TransferEvent } from '../../types'

/** 摘要进度同步节流时间，避免大批量传输时逐帧重算整个批次 */
const BATCH_SUMMARY_SYNC_MS = 200
/** 进度状态更新的最小间隔：进度事件最高每帧都到，上万文件的会话每帧全量拷贝会把主线程打满 */
const TRANSFER_FLUSH_MIN_MS = 100

interface ChatTransferSyncDeps {
  activeRef: MutableRefObject<string | null>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  setByPeer: Dispatch<SetStateAction<Record<string, ChatMessage[]>>>
  setChatMessages: Dispatch<SetStateAction<ChatMessage[]>>
  noteBatchMessages: (messages: ChatMessage[]) => void
}

/** 合并高频传输进度事件，按节流窗口批量写入消息与批次摘要 */
export function useChatTransferSync({
  activeRef,
  byPeerRef,
  setByPeer,
  setChatMessages,
  noteBatchMessages,
}: ChatTransferSyncDeps) {
  const pendingTransfersRef = useRef(new Map<string, TransferEvent>())
  const transferFrameRef = useRef<number | null>(null)
  /** 上次 flush 的时间：进度事件按 RAF 到达时批量合并太频繁，大列表全量拷贝按最小间隔节流 */
  const lastFlushAtRef = useRef(0)
  /** 摘要进度同步节流时间，避免大批量传输时逐帧重算整个批次 */
  const batchSyncAtRef = useRef(0)

  /** 把一帧/一个节流窗口内累积的进度事件合并成一次状态更新 */
  const flushTransfers = useCallback(() => {
    transferFrameRef.current = null
    lastFlushAtRef.current = performance.now()
    const pending = pendingTransfersRef.current
    if (pending.size === 0) return
    pendingTransfersRef.current = new Map()
    const updates = Array.from(pending.values())
    // 按 peer 归并进度：重新显示窗口时可能积压上千条进度，
    // 必须每个 peer 只遍历一次消息列表，避免 O(积压数 × 消息数)
    const peerUpdates = new Map<string, Map<string, TransferEvent>>()
    for (const transfer of updates) {
      let group = peerUpdates.get(transfer.peerId)
      if (!group) {
        group = new Map()
        peerUpdates.set(transfer.peerId, group)
      }
      group.set(transfer.id, transfer)
    }
    // 批次摘要复用同一份按 peer 的消息索引，避免逐条重建
    const peerSources = new Map<string, Map<string, ChatMessage>>()
    for (const peerId of peerUpdates.keys()) {
      peerSources.set(
        peerId,
        new Map((byPeerRef.current[peerId] ?? []).map((item) => [item.id, item])),
      )
    }
    setByPeer((prev) => {
      let next = prev
      for (const [peerId, group] of peerUpdates) {
        const list = prev[peerId]
        if (!list) continue
        let changed = false
        const updated = list.map((item) => {
          const transfer = group.get(item.id)
          if (!transfer) return item
          changed = true
          return {
            ...item,
            transferred: transfer.transferred,
            fileSize: item.fileSize ?? transfer.size,
            status: transfer.status as ChatMessage['status'],
          }
        })
        if (changed) next = { ...next, [peerId]: updated }
      }
      return next
    })
    // 进度同步进批次摘要：宫格和文件弹层都以摘要为渲染源，不能只更新聊天消息
    const now = performance.now()
    const terminalUpdate = updates.some(
      (transfer) => transfer.status !== 'sending' && transfer.status !== 'receiving',
    )
    if (terminalUpdate || now - batchSyncAtRef.current >= BATCH_SUMMARY_SYNC_MS) {
      batchSyncAtRef.current = now
      const batchUpdates: ChatMessage[] = []
      for (const [peerId, group] of peerUpdates) {
        const index = peerSources.get(peerId)
        for (const transfer of group.values()) {
          const source = index?.get(transfer.id)
          if (!source?.batchId) continue
          batchUpdates.push({
            ...source,
            transferred: transfer.transferred,
            fileSize: source.fileSize ?? transfer.size,
            status: transfer.status as ChatMessage['status'],
          })
        }
      }
      if (batchUpdates.length > 0) noteBatchMessages(batchUpdates)
    }
    const active = activeRef.current
    if (!active) return
    const activeGroup = peerUpdates.get(active)
    if (!activeGroup || activeGroup.size === 0) return
    setChatMessages((prev) => {
      let changed = false
      const updated = prev.map((item) => {
        const transfer = activeGroup.get(item.id)
        if (!transfer) return item
        changed = true
        return {
          ...item,
          transferred: transfer.transferred,
          fileSize: item.fileSize ?? transfer.size,
          status: transfer.status as ChatMessage['status'],
        }
      })
      return changed ? updated : prev
    })
  }, [activeRef, byPeerRef, noteBatchMessages, setByPeer, setChatMessages])

  const scheduleFlush = useCallback(() => {
    if (transferFrameRef.current !== null) return
    const wait = Math.max(0, TRANSFER_FLUSH_MIN_MS - (performance.now() - lastFlushAtRef.current))
    transferFrameRef.current = window.setTimeout(() => flushTransfers(), wait)
  }, [flushTransfers])

  const handleTransfer = useCallback(
    (transfer: TransferEvent) => {
      pendingTransfersRef.current.set(transfer.id, transfer)
      scheduleFlush()
    },
    [scheduleFlush],
  )

  /** 批量进度事件：后端已按批下发，合并后一次 flush */
  const handleTransfers = useCallback(
    (transfers: TransferEvent[]) => {
      if (transfers.length === 0) return
      for (const transfer of transfers) {
        pendingTransfersRef.current.set(transfer.id, transfer)
      }
      scheduleFlush()
    },
    [scheduleFlush],
  )

  return { handleTransfer, handleTransfers }
}
