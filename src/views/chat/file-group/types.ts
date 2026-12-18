import type { BatchUploadMessage, ChatMessage } from '../../../types'

export type BatchRecvState = 'waiting' | 'receiving' | 'paused' | 'partial' | 'failed' | 'done'

export interface FileGroupItemProps {
  batch: BatchUploadMessage
  selfName: string
  /** 对方是否在线，接收端据此把掉线的进行中批次切到暂停态 */
  peerOnline?: boolean
  /** 正在删除 / 撤回：整张卡片显示 loading */
  deleting?: boolean
  /** 列表层统一批量检测出的失效文件路径，避免每个分组各发一次 IPC */
  missingFiles: Set<string>
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onShareFile: (file: ChatMessage) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void | Promise<void>
  onDeleteMany: (ids: string[], peerId: string, recall: boolean) => void | Promise<void>
  onDeleteBatch: (batchId: string, peerId: string, recall: boolean) => void | Promise<void>
  onToggleFavorite: (id: string) => void
  /** 该批次是否已整批收藏 */
  batchFavorited: boolean
  /** 整批收藏：一次只写一条批次记录 */
  onToggleBatchFavorite: (batchId: string, favorited: boolean) => void
  /** 无真实批次号的聚合组：一次批量处理组内文件 */
  onToggleFilesFavorite: (ids: string[], favorited: boolean) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onOpenFolder: (path: string) => void
  onSend: () => void
  onRetryFile: (file: ChatMessage) => void | Promise<void>
  onScanStatuses?: () => void
  /** 整批暂停 / 继续接收（对方正在传输的批量文件） */
  onSetReceiveBatchPaused: (batchId: string, peerId: string, paused: boolean) => void | Promise<void>
  /** 取消整批接收：卡片消失并让对方停止剩余文件 */
  onCancelReceiveBatch: (batchId: string, peerId: string) => void | Promise<void>
  /** 整批暂停 / 继续发送（本机正在发送的批量文件） */
  onSetSendBatchPaused: (batchId: string, paused: boolean) => void | Promise<void>
  /** 取消整批发送：未完成的文件标记为已取消 */
  onCancelSendBatch: (batchId: string, peerId: string) => void | Promise<void>
  /** 发送方点击批次卡片：重新打开批量发送进度弹窗 */
  onOpenBatchProgress: (peerId: string, batchId: string, total: number) => void
  /** 重试整批失败的文件：发送方续传，接收方请求对方重发 */
  onRetryBatch: (batchId: string, peerId: string, direction: 'in' | 'out') => void | Promise<void>
}

export interface FileGroupActionLock {
  busy: boolean
  pending: string | null
  run: (key: string, action: () => void | Promise<void>) => Promise<void>
}
