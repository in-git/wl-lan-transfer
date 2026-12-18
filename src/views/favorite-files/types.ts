import type { NoteColorId } from '../../lib/noteColors'
import type { BatchFavorite, ChatMessage, Note } from '../../types'

export type FavoriteMode = 'files' | 'messages'
export type FavoriteFileView = 'grid' | 'list'
export type FavoriteColorFilter = NoteColorId | 'all'

export interface FavoriteFilesViewProps {
  /** files：只显示收藏文件；messages：只显示收藏便签 */
  mode: FavoriteMode
  files: ChatMessage[]
  /** 批次收藏：一批文件一条记录，直接按快照渲染 */
  batchFavorites?: BatchFavorite[]
  /** 全部收藏消息（含文本），用于回填补齐历史便签的来源设备名 */
  favoriteMessages?: ChatMessage[]
  notes: Note[]
  onOpen: (path: string) => void
  onReveal: (path: string) => void
  onToggleFavorite: (id: string) => void
  /** 文件夹卡片整体取消收藏：一次处理同批全部文件 */
  onUnfavoriteFiles: (ids: string[]) => void
  /** 批次收藏整体取消：一次删除多条批次记录 */
  onUnfavoriteBatches?: (batchIds: string[]) => void
  onSendMessages: (peerId: string, messages: ChatMessage[]) => void
  onCreateNote: (title: string, content: string, color: string) => void
  onUpdateNote: (id: string, title: string, content: string, color: string) => void
  onDeleteNote: (note: Note) => void
  onChangeNoteColor: (id: string, color: string) => void
  onReorderNotes: (ids: string[]) => void
  onDownload?: (path: string) => void
  onNativeDrag?: (path: string, shiftKey: boolean) => void
  onFileOpening?: () => void
  onRetryFile?: (file: ChatMessage) => void
  onScanStatuses?: () => void
  /** 便签预览里链接的打开方式，走系统浏览器 */
  onOpenUrl?: (url: string) => void
}

export interface FavoriteFileGroup {
  key: string
  files: ChatMessage[]
  batchId?: string
  total?: number
  totalSize?: number
}
