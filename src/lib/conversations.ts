import type {
  BatchSummary,
  BatchUploadMessage,
  ChatMessage,
  ConversationTarget,
  Peer,
  TrustedPeer,
} from '../types'
import { t } from '../i18n'
import { isLargeFileMessage } from './format'
import { isShadowPeer } from './shadowPeers'

/** 合并一条消息（同 ID 覆盖），保持时间顺序 */
export function mergeMessage(
  existing: ChatMessage[] | undefined,
  message: ChatMessage,
): ChatMessage[] {
  const list = existing ? [...existing] : []
  const index = list.findIndex((item) => item.id === message.id)
  if (index >= 0) {
    list[index] = { ...list[index], ...message }
  } else {
    list.push(message)
  }
  list.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
  return list
}

/** 批量合并消息：一次建索引、一次排序，避免逐条 mergeMessage 的重复扫描 */
export function mergeMessages(
  existing: ChatMessage[] | undefined,
  incoming: ChatMessage[],
): ChatMessage[] {
  if (incoming.length === 0) return existing ?? []
  const map = new Map<string, ChatMessage>()
  for (const message of existing ?? []) map.set(message.id, message)
  for (const message of incoming) {
    const current = map.get(message.id)
    map.set(message.id, current ? { ...current, ...message } : message)
  }
  const list = Array.from(map.values())
  list.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
  return list
}

/** 将历史消息按设备分组 */
export function groupHistory(history: ChatMessage[]): Record<string, ChatMessage[]> {  const grouped: Record<string, ChatMessage[]> = {}
  for (const message of history) {
    if (!grouped[message.peerId]) grouped[message.peerId] = []
    grouped[message.peerId].push(message)
  }
  Object.values(grouped).forEach((list) =>
    list.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts),
  )
  return grouped
}

/** 把同一批次的消息包装成一条“批量上传”展示消息，明细由摘要提供 */
export function groupFileMessages(
  messages: ChatMessage[],
  batchSummaries: Record<string, BatchSummary> = {},
): Array<ChatMessage | BatchUploadMessage> {
  const groups: Array<ChatMessage | BatchUploadMessage> = []
  const seenBatches = new Set<string>()

  for (const message of messages) {
    if (
      message.kind !== 'file' ||
      isLargeFileMessage(message) ||
      message.status === 'confirm'
    ) {
      groups.push(message)
      continue
    }

    const batchId = message.batchId
    if (!batchId) {
      groups.push(message)
      continue
    }
    if (seenBatches.has(batchId)) continue

    const summary = batchSummaries[batchId]
    // 摘要缺失时从当前可见消息自动组合，清空记录/刷新后仍能保持宫格
    const sameBatch = messages.filter(
      (item) =>
        item.batchId === batchId &&
        item.kind === 'file' &&
        item.status !== 'confirm' &&
        !isLargeFileMessage(item),
    )
    const previewFiles =
      summary && summary.previewFiles.length > 0
        ? summary.previewFiles
        : sameBatch.slice(0, 40)
    const total = summary && summary.total > 1 ? summary.total : sameBatch.length
    if (total <= 1 || previewFiles.length === 0) {
      groups.push(message)
      continue
    }
    seenBatches.add(batchId)

    const first = previewFiles[0] ?? message
    groups.push({
      id: `batch:${batchId}`,
      kind: 'batch',
      batchId,
      peerId: first.peerId,
      peerName: first.peerName,
      direction: first.direction,
      ts: first.ts,
      seq: first.seq,
      senderTs: first.senderTs,
      total,
      previewFiles,
    })
  }

  return groups
}

/** 收藏文件按发送批次聚合；无批次号的旧数据回退到连续发送的时间窗 */
export function groupFilesByBatch(messages: ChatMessage[]): ChatMessage[][] {
  const groups: ChatMessage[][] = []
  const WINDOW = 30_000
  for (const message of messages) {
    if (message.kind !== 'file') continue
    const group = groups[groups.length - 1]
    const prev = group ? group[group.length - 1] : undefined
    const sameBatch = Boolean(message.batchId) && prev?.batchId === message.batchId
    const nearInTime =
      Boolean(prev) &&
      !message.batchId &&
      !prev?.batchId &&
      prev?.direction === message.direction &&
      Math.abs((prev?.ts ?? 0) - message.ts) <= WINDOW
    if (group && (sameBatch || nearInTime)) group.push(message)
    else groups.push([message])
  }
  return groups
}

/** 从历史消息中整理出已离线的会话 */
export function buildOfflineConversations(
  peers: Peer[],
  byPeer: Record<string, ChatMessage[]>,
): { id: string; name: string }[] {
  const onlineIds = new Set(peers.map((peer) => peer.id))
  const map = new Map<string, string>()
  Object.entries(byPeer).forEach(([id, list]) => {
    if (isShadowPeer(id) || onlineIds.has(id) || list.length === 0) return
    map.set(id, list[list.length - 1].peerName)
  })
  return Array.from(map, ([id, name]) => ({ id, name }))
}

/** 解析当前聊天对象：优先在线设备，否则使用历史消息中的离线信息 */
export function resolveActivePeer(
  activePeerId: string | null,
  peers: Peer[],
  byPeer: Record<string, ChatMessage[]>,
  trusted: TrustedPeer[] = [],
): ConversationTarget | null {
  if (!activePeerId) return null

  const online = peers.find((peer) => peer.id === activePeerId)
  if (online) {
    return {
      id: online.id,
      name: online.nickname,
      ip: online.ip,
      port: online.port,
      online: true,
      platform: online.platform,
    }
  }

  const list = byPeer[activePeerId] ?? []
  const last = list[list.length - 1]
  const trustedName = trusted.find((peer) => peer.id === activePeerId)?.nickname
  return {
    id: activePeerId,
    name: last?.peerName ?? trustedName ?? t('status.unknownDeviceName'),
    ip: '',
    port: 0,
    online: false,
  }
}
