import type { ChatMessage, ConversationTarget, Peer } from '../types'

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
  list.sort((a, b) => a.ts - b.ts)
  return list
}

/** 将历史消息按设备分组 */
export function groupHistory(history: ChatMessage[]): Record<string, ChatMessage[]> {
  const grouped: Record<string, ChatMessage[]> = {}
  for (const message of history) {
    if (!grouped[message.peerId]) grouped[message.peerId] = []
    grouped[message.peerId].push(message)
  }
  Object.values(grouped).forEach((list) => list.sort((a, b) => a.ts - b.ts))
  return grouped
}

/** 从历史消息中整理出已离线的会话 */
export function buildOfflineConversations(
  peers: Peer[],
  byPeer: Record<string, ChatMessage[]>,
): { id: string; name: string }[] {
  const onlineIds = new Set(peers.map((peer) => peer.id))
  const map = new Map<string, string>()
  Object.entries(byPeer).forEach(([id, list]) => {
    if (onlineIds.has(id) || list.length === 0) return
    map.set(id, list[list.length - 1].peerName)
  })
  return Array.from(map, ([id, name]) => ({ id, name }))
}

/** 解析当前聊天对象：优先在线设备，否则使用历史消息中的离线信息 */
export function resolveActivePeer(
  activePeerId: string | null,
  peers: Peer[],
  byPeer: Record<string, ChatMessage[]>,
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
    }
  }

  const list = byPeer[activePeerId] ?? []
  const last = list[list.length - 1]
  return {
    id: activePeerId,
    name: last?.peerName ?? '未知设备',
    ip: '',
    port: 0,
    online: false,
  }
}
