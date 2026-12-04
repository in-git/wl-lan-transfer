export interface Peer {
  id: string
  nickname: string
  ip: string
  port: number
  lastSeen: number
  platform: string
}

export type MessageStatus = 'sending' | 'receiving' | 'paused' | 'done' | 'failed'

export interface ChatMessage {
  id: string
  peerId: string
  peerName: string
  direction: 'in' | 'out'
  kind: 'text' | 'file'
  text?: string | null
  fileName?: string | null
  fileSize?: number | null
  filePath?: string | null
  status: MessageStatus
  ts: number
  /** 是否标记为重要文件 */
  starred?: boolean
  /** 仅前端使用：本次传输已完成的字节数 */
  transferred?: number
}

export interface TransferEvent {
  id: string
  peerId: string
  direction: 'in' | 'out'
  fileName: string
  size: number
  transferred: number
  status: string
}

export interface SelfInfo {
  id: string
  nickname: string
  ip: string
  httpPort: number
  apiBase: string
  downloadDir: string
}

export interface ConfigOut {
  selfId: string
  nickname: string
  downloadDir: string
}

export interface ConversationTarget {
  id: string
  name: string
  ip: string
  port: number
  online: boolean
  platform?: string
}

export interface HistoryPage {
  messages: ChatMessage[]
  hasMore: boolean
}

export interface PcUpdateInfo {
  version: string
  downloadUrl: string
  sha256: string
  releaseNotes: string[]
}
