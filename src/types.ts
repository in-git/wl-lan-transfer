export interface Peer {
  id: string
  nickname: string
  ip: string
  port: number
  lastSeen: number
  platform: string
}

/** 信任级别：0 陌生设备，1 普通信任，2 绝对信任 */
export type TrustLevel = 0 | 1 | 2

/** 信任设备记录 */
export interface TrustedPeer {
  id: string
  nickname: string
  level: TrustLevel
  since: number
}

/** 向陌生设备发送文件前的确认请求 */
export interface FileSendConfirm {
  peerId: string
  peerName: string
  paths: string[]
}

/** 本机发起的绝对信任配对 */
export interface TrustPairingInfo {
  requestId: string
  code: string
  peerId: string
  peerName: string
  peerPort: number
}

/** 收到的绝对信任配对请求 */
export interface TrustIncomingRequest {
  requestId: string
  code: string
  from: string
  fromName: string
  fromIp: string
}

/** 对方取消信任 */
export interface TrustRevokedEvent {
  peerId: string
  peerName: string
}

/** 配对结果事件 */
export interface TrustResultEvent {
  requestId: string
  peerId: string
  peerName: string
  approved: boolean
}

/** 绝对信任配对弹窗状态 */
export interface TrustPairingState {
  requestId: string
  code: string
  peerId: string
  peerName: string
  status: 'waiting' | 'success' | 'failed'
  message?: string
}

/** 本地影分身：虚拟设备，消息与文件仅保存在本机 */
export interface ShadowPeer {
  id: string
  name: string
  /** 置顶显示，支持拖拽排序 */
  pinned?: boolean
}

/** 远程共享流程的系统提示，居中展示在聊天流中 */
export interface SystemNotice {
  id: string
  text: string
  ts: number
}

/** 对端撤回消息：在聊天流中给出居中提示 */
export interface PeerRecallEvent {
  peerId: string
  peerName: string
  kind: 'text' | 'file'
  fileName?: string | null
  batchId?: string | null
  batchName?: string | null
}

/** 对端取消接收文件：在聊天流中给出居中提示 */
export interface PeerCancelReceiveEvent {
  peerId: string
  peerName: string
  fileName?: string | null
  batchId?: string | null
  batchName?: string | null
  count: number
}

/** 收到的远程访问申请 */
export interface RemoteAccessIncomingRequest {
  requestId: string
  from: string
  fromName: string
  fromIp: string
  /** 对方请求重新选择共享目录 */
  reselect?: boolean
}

/** 远程访问会话状态事件 */
export interface RemoteAccessStateEvent {
  peerId: string
  peerName: string
  status: 'granted' | 'denied' | 'revoked'
  roots: string[]
  message?: string | null
}

/** 对端取消了远程访问申请 */
export interface RemoteAccessRequestCancelledEvent {
  requestId: string
  from: string
  fromName: string
}

/** 远程目录项 */
export interface RemoteEntry {
  name: string
  path: string
  isDir: boolean
  size: number
  modified: number
  /** 目录内项目数，-1 表示未知 */
  childCount?: number
  /** 直接子文件夹数，-1 表示未知 */
  subDirCount?: number
}

/** 本机被访问状态 */
export interface RemoteSharedAccessState {
  peerId: string
  peerName: string
  status: 'active' | 'ended'
  roots: string[]
}

/** 远程目录浏览结果 */
export interface RemoteListing {
  path: string
  entries: RemoteEntry[]
}

export interface RemoteSelectionItem {
  path: string
  name: string
  isDir: boolean
}

/** 一键迁移选中的远程目录组 */
export interface RemoteMigrationGroup {
  key: string
  name: string
  path: string
  isDir: boolean
  size: number
}

/** 一键迁移文件清单项 */
export interface RemoteMigrationFile {
  path: string
  name: string
  relDir: string
  size: number
  groupKey: string
  groupName: string
}

/** 本机发起的远程访问状态 */
export interface RemoteAccessSessionState {
  status: 'pending' | 'granted'
  roots: string[]
  /** 待授权倒计时截止时间（毫秒时间戳），仅 pending 时存在 */
  deadline?: number
}

/** 单条远程访问关系，用于界面状态对账 */
export interface AccessInfo {
  peerId: string
  peerName: string
  roots: string[]
}

/** 本机远程访问关系快照：sessions 为控制别人，shared 为共享给别人 */
export interface AccessSnapshot {
  sessions: AccessInfo[]
  shared: AccessInfo[]
}

/** 本地文件写入远端目录的进度事件 */
export interface RemoteUploadProgress {
  id: string
  peerId: string
  path: string
  uploaded: number
  total: number
  failed: number
  done: boolean
}

/** 控制方下载任务事件 */
export interface RemoteDownloadEvent {
  id: string
  peerId: string
  peerName: string
  fileName: string
  total: number
  received: number
  status: 'downloading' | 'paused' | 'done' | 'failed' | 'canceled'
  target?: string | null
  error?: string | null
}

/** 共享方看到的入站下载事件 */
export interface SharedDownloadEvent {
  id: string
  peerId: string
  peerName: string
  fileName: string
  total: number
  received: number
  status: 'downloading' | 'paused' | 'done' | 'failed' | 'canceled'
}

/** 共享方操作轨迹 */
export interface SharedActivityEntry {
  id: string
  peerId: string
  peerName: string
  kind: string
  detail: string
  ts: number
}

export type MessageStatus = 'pending' | 'sending' | 'receiving' | 'paused' | 'done' | 'failed' | 'confirm' | 'canceled' | 'missing' | 'abandoned'

export interface ChatMessage {
  id: string
  peerId: string
  peerName: string
  direction: 'in' | 'out'
  kind: 'text' | 'file' | 'remote_import'
  text?: string | null
  fileName?: string | null
  fileSize?: number | null
  filePath?: string | null
  status: MessageStatus
  /** 本机创建/接收时刻，排序锚点 */
  ts: number
  /** 本机写入顺序的单调序号，排序主键 */
  seq: number
  /** 发送方时间戳，仅用于展示 */
  senderTs?: number
  /** 传输中断等错误提示 */
  errorMessage?: string | null
  /** 是否收藏 */
  favorited?: boolean
  /** 是否为富文本卡片模式发送的文本消息 */
  rich?: boolean
  /** 仅前端使用：本次传输已完成的字节数 */
  transferred?: number
  /** 传输耗时（毫秒），传输完成后由后端记录，暂停时长不计入 */
  durationMs?: number
  /** 同一批多文件发送共享的批次 ID，用于合并提醒 */
  batchId?: string | null
  /** 批量传输的文件夹名，空值表示未命名 */
  batchName?: string | null
  /** 本批次文件总数：发送端下发，接收端收齐前也据此显示批次占位卡片 */
  batchTotal?: number | null
  /** 发送方相对路径（拖入文件夹时保留目录结构），接收端据此镜像子目录 */
  relPath?: string | null
  /** 暂停原因：user 用户手动暂停 | network 断线自动暂停，等待重连后续传 */
  pauseReason?: string | null
  /** 已用过的自动重传次数（每个文件最多一次） */
  retryCount?: number
}

/** 批次收藏中的文件快照：只保留卡片渲染需要的字段 */
export interface BatchFavoriteFile {
  id: string
  fileName?: string | null
  fileSize?: number | null
  filePath?: string | null
  status: string
  ts: number
  seq: number
}

/** 批次级收藏：一批文件只存一条记录（批次 id + 元信息 + 待展示快照） */
export interface BatchFavorite {
  id: string
  batchId: string
  peerId: string
  peerName: string
  direction: 'in' | 'out'
  batchName?: string | null
  total: number
  totalBytes: number
  ts: number
  senderTs: number
  favoritedAt: number
  previewFiles: BatchFavoriteFile[]
}

/** 上传队列快照：后端按批聚合，避免逐文件下发 */
export interface UploadQueueGroup {
  groupId: string
  batchId: string | null
  peerId: string
  /** 对端离线或熔断，整组暂停取槽 */
  frozen: boolean
  running: number
  queued: number
  paused: number
}

export interface UploadQueueSnapshot {
  groups: UploadQueueGroup[]
  smallSlots: number
  smallUsed: number
  largeSlots: number
  largeUsed: number
  queuedFiles: number
  runningFiles: number
}

/** 大批量拖入发送时的全屏进度弹窗状态 */
export interface BatchSendState {
  /** 本地会话号：准备阶段还没有后端批次号时用它在多个并发批次间定位 */
  sessionId: string
  peerId: string
  peerName: string
  /** 本批次的批次号，用于定位同批消息 */
  batchId: string | null
  /** 准备阶段：弹窗已弹出但后端尚未创建消息，进度只看 total / totalBytes */
  preparing?: boolean
  /** 本批次文件总数 */
  total?: number
  /** 本批次文件总字节数 */
  totalBytes?: number
  /** 准备阶段已处理的文件数，与 total 配对显示 */
  prepared?: number
  /** 准备阶段已处理的字节数 */
  preparedBytes?: number
  /** 用户手动收起弹窗：传输继续，仅不再显示 */
  dismissed?: boolean
}

/** 后端批量发送准备进度 */
export interface UploadPrepareEvent {
  batchId: string
  peerId: string
  processed: number
  total: number
  bytes: number
}

/** 聊天流中的批量上传展示消息：把一组文件消息包装成一条消息 */
export interface BatchUploadMessage {
  id: string
  kind: 'batch'
  peerId: string
  peerName: string
  direction: 'in' | 'out'
  ts: number
  seq: number
  senderTs?: number
  batchId: string
  /** 聊天页把连续发送的单个小文件临时聚合：没有真实批次号，仅用于展示 */
  cluster?: boolean
  /** 批量文件夹名，空值表示未命名 */
  batchName?: string | null
  total: number
  /** 已完成传输的文件数 */
  done: number
  /** 已失败的文件数，用于判断整批是否已经结束 */
  failed?: number
  /** 已取消的文件数，整批结束判断同样计入 */
  canceled?: number
  /** 源文件丢失的文件数，整批结束判断同样计入 */
  missing?: number
  /** 放弃重传的文件数，整批结束判断同样计入 */
  abandoned?: number
  /** 用户暂停的文件数，卡片据此判断整批是否处于暂停态 */
  paused?: number
  /** 因对端不可达而自动暂停的文件数，只表示等待对方 */
  networkPaused?: number
  /** 批次内文件总字节数，用于卡片展示总大小 */
  totalBytes?: number
  /** 正在自动重传失败文件：保持传输卡片，不提前落九宫格 */
  retrying?: boolean
  /** 后台仍在扫描 / 加入文件：扫描结束前不能判定整批完成 */
  scanning?: boolean
  /** 整批传输耗时（毫秒），完成后固定 */
  elapsedMs?: number
  previewFiles: ChatMessage[]
}

/** 视频分享链接预览信息 */
export interface LinkPreview {
  url: string
  title: string
  cover?: string | null
  author?: string | null
  duration?: number | null
  site: string
}

/** 收藏便签：独立于聊天消息收藏状态的便签 */
export interface Note {
  id: string
  title: string
  /** 纯文本，或带 data-lanlink-rich 标记的富文本 HTML（可编辑） */
  content: string
  /** 收藏时的原始内容快照，只读，编辑不影响它 */
  originalContent?: string
  color: string
  sortIndex: number
  /** message：从聊天消息收藏而来；manual：本机新增 */
  source: 'message' | 'manual'
  /** 收藏来源设备昵称，来自消息时记录 */
  sourceName?: string
  sourceMessageId?: string | null
  createdAt: number
}

/** 回收站条目摘要：列表只拉元信息，批量文件不整批返回，避免拉取全量消息 */
export interface TrashItem {
  /** 回收站条目 ID，与消息 ID 无关 */
  id: string
  /** 删除时刻 */
  deletedAt: number
  /** manual：手动删除；clear：清空聊天记录 */
  source: 'manual' | 'clear'
  /** 条目内消息总数：批量文件为整批文件数 */
  total: number
  /** 文件条目的字节总大小 */
  totalSize: number
  /** 展示用的首条消息；批量文件仅含首条，恢复/删除按 id 由后端取完整数据 */
  message: ChatMessage
}

/** 回收站列表分页结果 */
export interface TrashItemsPage {
  /** 当前页条目摘要 */
  items: TrashItem[]
  /** 条目总数 */
  total: number
  /** 是否还有更多条目 */
  hasMore: boolean
}

/** 后台清理任务启动回执：元数据已移除，磁盘文件删除转入后台队列 */
export interface TrashCleanupStart {
  taskId: string
  /** 本次待删文件数 */
  total: number
}

/** 后台清理任务进度/结果事件 */
export interface TrashCleanupEvent {
  taskId: string
  phase: 'queued' | 'running' | 'done' | 'canceled'
  total: number
  deleted: number
  failed: number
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

/** 清空会话记录后，被保留下来的消息（如收藏文件） */
export interface MessagesClearedEvent {
  peerId: string
  messages: ChatMessage[]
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
  contextMenuEnabled: boolean
  screenshotHotkey: string
  screenshotEnabled: boolean
  dragPanelEnabled: boolean
}

/** 右键菜单「分享到其他设备」待处理请求 */
export interface ShareRequest {
  paths: string[]
}

export interface ConversationTarget {
  id: string
  name: string
  ip: string
  port: number
  online: boolean
  platform?: string
}

/** 批次内失败文件明细：供进度弹窗展示与逐个重试 */
export interface BatchFailedFile {
  id: string
  fileName?: string | null
  fileSize?: number | null
  filePath?: string | null
  errorMessage?: string | null
}

export interface BatchSummary {
  batchId: string
  /** 批量文件夹名，空值表示未命名 */
  batchName?: string | null
  /** 批次元信息：bulk 批次不生成预览文件，卡片由摘要字段渲染 */
  peerId?: string
  peerName?: string
  direction?: 'in' | 'out'
  ts?: number
  seq?: number
  senderTs?: number
  /** 整批传输耗时（毫秒），完成后固定 */
  elapsedMs?: number
  total: number
  /** 已完成传输的文件数，按整批统计 */
  done?: number
  /** 已失败的文件数，按整批统计 */
  failed?: number
  /** 源文件丢失、无法重传的文件数 */
  missing?: number
  /** 重传机会用尽后放弃的文件数 */
  abandoned?: number
  /** 已取消的文件数，按整批统计 */
  canceled?: number
  /** 用户暂停的文件数，按整批统计 */
  paused?: number
  /** 因对端不可达而自动暂停的文件数，按整批统计 */
  networkPaused?: number
  /** 已传输字节数，按整批统计 */
  transferred?: number
  /** 批次文件总字节数 */
  totalBytes?: number
  /** 待发队列中的文件数 */
  pending?: number
  /** 正在自动重传失败文件：两端据此保持批次卡片，重传结束再展示九宫格 */
  retrying?: boolean
  /** 后台仍在扫描 / 加入文件：扫描结束前不能判定整批完成 */
  scanning?: boolean
  /** 当前失败文件明细：路径、大小、名称与失败原因 */
  failedFiles?: BatchFailedFile[]
  previewFiles: ChatMessage[]
}

/** 批次自动重传状态事件 */
export interface BatchRetryingEvent {
  batchId: string
  retrying: boolean
}

/** 批量发送命令的返回摘要：完整消息由 chat-messages 分片事件送达 */
export interface SendFilesResult {
  batchId: string | null
  total: number
  totalBytes: number
  /** 整批是否进入离线待发队列 */
  queued: boolean
  /** 前 40 条消息 */
  preview: ChatMessage[]
}

/** bulk 大批次建批命令的返回摘要：明细由 batch-summary 与批次分页提供 */
export interface BulkSendResult {
  batchId: string | null
  total: number
  totalBytes: number
  /** 整批是否进入离线待发队列 */
  queued: boolean
  /** 准备阶段被过滤掉的文件数 */
  invalidCount: number
  /** 批次摘要（含前 40 条预览） */
  summary: BatchSummary | null
  preview: ChatMessage[]
}

export interface HistoryPage {
  messages: ChatMessage[]
  batches: BatchSummary[]
  hasMore: boolean
}

export interface BatchPageMeta {
  path: string
  exists: boolean
}

export interface BatchFilesPage {
  files: ChatMessage[]
  metas: BatchPageMeta[]
  total: number
  hasMore: boolean
}

/** 批量读取的文件元信息 */
export interface FileMeta {
  path: string
  name: string
  size: number
  exists: boolean
}

/** 外部拖入文件后，交给聊天输入框加入待发送区的请求 */
export interface DropRequest {
  id: number
  peerId: string
  paths: string[]
  /** 与 paths 一一对应的相对路径，用于接收端镜像目录结构 */
  relPaths?: string[]
  /** 拖入瞬间预建的批量会话，展开完成后复用，避免重复建会话/重复弹窗 */
  preSessionId?: string
}

/** 拖入事件来源：主窗口落点或桌面拖拽面板命中的目标设备 */
export interface DropRoute {
  surface?: string
  peerId?: string | null
}

export interface I18nRow {
  key: string
  zh: string
  en: string
  module?: string
}

export interface I18nPayload {
  rows: I18nRow[]
}

/** 备份导出范围 */
export interface ExportOptions {
  includeHistory: boolean
  includeNotes: boolean
  includeTrust: boolean
  includeFiles: boolean
}

/** 数据占用统计 */
export interface DataUsage {
  messages: number
  notes: number
  trusted: number
  files: number
  fileBytes: number
  dataBytes: number
  totalBytes: number
}

export interface ExportResult {
  path: string
  bytes: number
  entries: number
  messages: number
  files: number
  fileBytes: number
}

/** 导入前的备份摘要 */
export interface ImportPreview {
  formatVersion: number
  appVersion: string
  platform: string
  exportedAt: number
  deviceId: string
  deviceName: string
  downloadRoot: string
  encrypted: boolean
  messages: number
  notes: number
  files: number
  fileBytes: number
  localStorageKeys: number
}

export interface ImportResult {
  mode: string
  backupPath: string
  messages: number
  notes: number
  trusted: number
  files: number
  skippedFiles: number
  hasLocalStorage: boolean
  localStorage: Record<string, string>
}

export interface BackupInfo {
  name: string
  path: string
  size: number
  createdAt: number
}

/** 启动时的一次性计数：只含标量，不含任何列表 */
export interface AppSummary {
  /** 收藏文件数（排除纯文本消息与富文本卡片） */
  favoriteFiles: number
  /** 收藏条目总数（文件 + 消息） */
  favoriteItems: number
  /** 便签数，界面上对应"收藏消息"数量 */
  notes: number
  trustedPeers: number
  /** 中断或卡住、可被 scan_file_statuses 修复的传输数 */
  staleTransfers: number
  /** 回收站条目数 */
  trash: number
}

/** 清空聊天时勾选项：只清对应设备子目录，清记录逻辑不受影响 */
export interface ClearFolders {
  received: boolean
  shared: boolean
  cache: boolean
}
