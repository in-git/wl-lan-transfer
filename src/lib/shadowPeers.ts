import type { ChatMessage, ShadowPeer } from '../types'

const PEERS_KEY = 'lanlink.shadowPeers'
const MSG_PREFIX = 'lanlink.shadow.messages.'

export const SHADOW_ID_PREFIX = 'shadow-'

export function isShadowPeer(peerId: string): boolean {
  return peerId.startsWith(SHADOW_ID_PREFIX)
}

function newShadowId(): string {
  return `${SHADOW_ID_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function createPeer(_existing: ShadowPeer[]): ShadowPeer {
  // 名称留空，展示时按序号生成，避免初始化时 i18n 尚未加载
  return { id: newShadowId(), name: '' }
}

export function loadShadowPeers(): ShadowPeer[] {
  try {
    const raw = localStorage.getItem(PEERS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as ShadowPeer[]
      const list = Array.isArray(parsed)
        ? parsed.filter((item) => item && typeof item.id === 'string' && isShadowPeer(item.id))
        : []
      if (list.length > 0) return list
    }
  } catch {
    /* 存储损坏时重建默认影分身 */
  }
  const first = [createPeer([])]
  saveShadowPeers(first)
  return first
}

export function saveShadowPeers(peers: ShadowPeer[]) {
  localStorage.setItem(PEERS_KEY, JSON.stringify(peers))
}

export function createShadowPeer(peers: ShadowPeer[]): ShadowPeer[] {
  const next = [...peers, createPeer(peers)]
  saveShadowPeers(next)
  return next
}

export function removeShadowPeer(peers: ShadowPeer[], peerId: string): ShadowPeer[] {
  // 始终保留至少一个影分身
  if (peers.length <= 1) return peers
  const next = peers.filter((item) => item.id !== peerId)
  saveShadowPeers(next)
  localStorage.removeItem(MSG_PREFIX + peerId)
  return next
}

export function loadShadowMessages(peerId: string): ChatMessage[] {
  try {
    const raw = localStorage.getItem(MSG_PREFIX + peerId)
    if (!raw) return []
    const parsed = JSON.parse(raw) as ChatMessage[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveShadowMessages(peerId: string, messages: ChatMessage[]) {
  localStorage.setItem(MSG_PREFIX + peerId, JSON.stringify(messages))
}

/** 生成本地影分身消息：直接落为已完成 */
export function shadowMessage(
  peerId: string,
  peerName: string,
  input: Pick<ChatMessage, 'kind' | 'text' | 'rich' | 'fileName' | 'fileSize' | 'filePath'> & {
    batchId?: string | null
  },
): ChatMessage {
  const ts = Date.now()
  return {
    id: `${SHADOW_ID_PREFIX}msg-${ts.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    peerId,
    peerName,
    direction: 'out',
    kind: input.kind,
    text: input.text ?? null,
    fileName: input.fileName ?? null,
    fileSize: input.fileSize ?? null,
    filePath: input.filePath ?? null,
    rich: input.rich,
    status: 'done',
    ts,
    seq: ts,
    transferred: input.fileSize ?? 0,
    batchId: input.batchId ?? null,
  }
}
