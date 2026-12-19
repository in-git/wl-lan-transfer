import { invoke } from '@tauri-apps/api/core'
import { startDrag, type DragResult } from '@crabnebula/tauri-plugin-drag'
import type {
  AccessSnapshot,
  AppSummary,
  BackupInfo,
  BatchFavorite,
  BatchFilesPage,
  BatchSummary,
  BulkSendResult,
  ChatMessage,
  ConfigOut,
  DataUsage,
  ExportOptions,
  ExportResult,
  FileMeta,
  HistoryPage,
  I18nImportResult,
  I18nPayload,
  I18nRow,
  ImportPreview,
  ImportResult,
  LinkPreview,
  Note,
  PcUpdateInfo,
  Peer,
  RemoteEntry,
  RemoteListing,
  RemoteMigrationFile,
  RemoteMigrationGroup,
  RemoteSelectionItem,
  SelfInfo,
  SendFilesResult,
  ShareRequest,
  TrashCleanupEvent,
  TrashCleanupStart,
  TrashItemsPage,
  TrustPairingInfo,
  TrustedPeer,
  UploadQueueSnapshot,
} from '../types'

const isAndroid = /Android/i.test(navigator.userAgent)

/** 同一时刻的配置读取合并为一次 IPC，避免启动阶段重复请求 */
let configRequest: Promise<ConfigOut> | null = null
const fetchConfig = (): Promise<ConfigOut> => {
  if (!configRequest) {
    configRequest = invoke<ConfigOut>('get_config').finally(() => {
      configRequest = null
    })
  }
  return configRequest
}

export const api = {
  getConfig: fetchConfig,
  exitApp: () => invoke<void>('exit_app'),
  resetApp: (deleteFiles: boolean) => invoke<void>('reset_app', { deleteFiles }),
  startApp: (nickname: string, downloadDir?: string) =>
    invoke<SelfInfo>('start_app', { nickname, downloadDir }),
  setDownloadDir: (path: string) => invoke<SelfInfo>('set_download_dir', { path }),
  setNickname: (nickname: string) => invoke<SelfInfo>('set_nickname', { nickname }),
  setContextMenu: (enabled: boolean) => invoke<void>('set_context_menu', { enabled }),
  setScreenshotHotkey: (hotkey: string) => invoke<void>('set_screenshot_hotkey', { hotkey }),
  setScreenshotEnabled: (enabled: boolean) =>
    invoke<void>('set_screenshot_enabled', { enabled }),
  setScreenshotHotkeyRecording: (recording: boolean) =>
    invoke<void>('set_screenshot_hotkey_recording', { recording }),
  openImages: (paths: string[], start: string) => invoke<void>('open_images', { paths, start }),
  takePendingShare: () => invoke<ShareRequest | null>('take_pending_share'),
  deleteMessage: (id: string, peerId: string, recall: boolean, deleteFile = false) =>
    invoke<void>('delete_message', { id, peerId, recall, deleteFile }),
  deleteMessages: (ids: string[], peerId: string, recall: boolean, deleteFile = false) =>
    invoke<void>('delete_messages', { ids, peerId, recall, deleteFile }),
  deleteBatch: (batchId: string, recall: boolean, deleteFile = false) =>
    invoke<void>('delete_batch', { batchId, recall, deleteFile }),
  getBatchFilesPage: (batchId: string, offset: number, limit: number) =>
    invoke<BatchFilesPage>('get_batch_files_page', { batchId, offset, limit }),
  clearMessages: (peerId: string, keepFavorite: boolean, intoTrash: boolean) =>
    invoke<ChatMessage[]>('clear_messages', { peerId, keepFavorite, intoTrash }),
  setMessageFavorite: (id: string, favorited: boolean) =>
    invoke<ChatMessage | null>('set_message_favorite', { id, favorited }),
  setMessagesFavorite: (ids: string[], favorited: boolean) =>
    invoke<ChatMessage[]>('set_messages_favorite', { ids, favorited }),
  getFavoriteFiles: () => invoke<ChatMessage[]>('get_favorite_files'),
  setBatchFavorite: (batchId: string, favorited: boolean) =>
    invoke<BatchFavorite | null>('set_batch_favorite', { batchId, favorited }),
  getBatchFavorites: () => invoke<BatchFavorite[]>('get_batch_favorites'),
  getBatchFavoriteIds: () => invoke<string[]>('get_batch_favorite_ids'),
  removeBatchFavorites: (batchIds: string[]) =>
    invoke<void>('remove_batch_favorites', { batchIds }),
  getTrashItems: (offset: number, limit: number, sortBy?: 'time' | 'size') =>
    invoke<TrashItemsPage>('get_trash_items', { offset, limit, sortBy }),
  restoreTrashItems: (ids: string[]) =>
    invoke<ChatMessage[]>('restore_trash_items', { ids }),
  deleteTrashItems: (ids: string[], deleteFiles = false) =>
    invoke<TrashCleanupStart | null>('delete_trash_items', { ids, deleteFiles }),
  clearTrash: (deleteFiles = false) =>
    invoke<TrashCleanupStart | null>('clear_trash', { deleteFiles }),
  cancelTrashCleanup: (taskId: string) =>
    invoke<void>('cancel_trash_cleanup', { taskId }),
  getTrashCleanupQueue: () =>
    invoke<TrashCleanupEvent[]>('get_trash_cleanup_queue'),
  peerFolderInfo: (peerId: string) => invoke<string | null>('peer_folder_info', { peerId }),
  ensurePeerFolder: (peerId: string, name: string) =>
    invoke<string>('ensure_peer_folder', { peerId, name }),
  deletePeerFolder: (
    peerId: string,
    clearReceived: boolean,
    clearShared: boolean,
    clearCache: boolean,
  ) =>
    invoke<void>('delete_peer_folder', { peerId, clearReceived, clearShared, clearCache }),
  getNotes: () => invoke<Note[]>('get_notes'),
  createNote: (input: {
    title: string
    content: string
    color: string
    source: 'message' | 'manual'
    sourceMessageId?: string | null
    sourceName?: string | null
  }) =>
    invoke<Note | null>('create_note', {
      title: input.title,
      content: input.content,
      color: input.color,
      source: input.source,
      sourceMessageId: input.sourceMessageId ?? null,
      sourceName: input.sourceName ?? null,
    }),
  deleteNote: (id: string) => invoke<Note | null>('delete_note', { id }),
  deleteNoteByMessage: (messageId: string) =>
    invoke<Note | null>('delete_note_by_message', { messageId }),
  setNoteColor: (id: string, color: string) =>
    invoke<Note | null>('set_note_color', { id, color }),
  updateNote: (input: { id: string; title: string; content: string; color?: string | null }) =>
    invoke<Note | null>('update_note', {
      id: input.id,
      title: input.title,
      content: input.content,
      color: input.color ?? null,
    }),
  reorderNotes: (ids: string[]) => invoke<void>('reorder_notes', { ids }),
  getTrustedPeers: () => invoke<TrustedPeer[]>('get_trusted_peers'),
  setTrustLevel: (peerId: string, nickname: string, level: number) =>
    invoke<TrustedPeer[]>('set_trust_level', { peerId, nickname, level }),
  startTrustPairing: (peerId: string) =>
    invoke<TrustPairingInfo>('start_trust_pairing', { peerId }),
  cancelTrustPairing: (requestId: string) =>
    invoke<void>('cancel_trust_pairing', { requestId }),
  respondTrustRequest: (requestId: string, code: string, accept: boolean) =>
    invoke<TrustedPeer[]>('respond_trust_request', { requestId, code, accept }),
  startRemoteAccess: (peerId: string) => invoke<void>('start_remote_access', { peerId }),
  requestRemoteReselect: (peerId: string) =>
    invoke<void>('request_remote_reselect', { peerId }),
  stopRemoteAccess: (peerId: string) => invoke<void>('stop_remote_access', { peerId }),
  disconnectRemoteAccess: (peerId: string) =>
    invoke<void>('disconnect_remote_access', { peerId }),
  respondRemoteAccess: (requestId: string, approved: boolean, roots: string[]) =>
    invoke<void>('respond_remote_access', { requestId, approved, roots }),
  listRemoteAccess: (peerId: string, path: string, enter?: boolean) =>
    invoke<RemoteListing>('list_remote_access', { peerId, path, enter: enter ?? false }),
  uploadRemoteAccessFiles: (
    peerId: string,
    path: string,
    files: string[],
  ) =>
    invoke<{ uploaded: number; failed: string[] }>('upload_remote_access_files', {
      peerId,
      path,
      files,
    }),
  uploadRemoteAccessDropBatch: (
    peerId: string,
    path: string,
    token: string,
  ) =>
    invoke<{ uploaded: number; failed: string[] }>('upload_remote_access_drop_batch', {
      peerId,
      path,
      token,
    }),
  listRemoteMigrationFiles: (peerId: string, groups: RemoteMigrationGroup[]) =>
    invoke<RemoteMigrationFile[]>('list_remote_migration_files', { peerId, groups }),
  listLocalMigrationFiles: (groups: RemoteMigrationGroup[]) =>
    invoke<RemoteMigrationFile[]>('list_local_migration_files', { groups }),
  remoteAccessPreviewUrl: (peerId: string, path: string) =>
    invoke<string>('remote_access_preview_url', { peerId, path }),
  remoteAccessAlive: (peerId: string) =>
    invoke<boolean>('remote_access_alive', { peerId }),
  getAccessState: () => invoke<AccessSnapshot>('get_access_state'),
  downloadRemoteAccessFile: (peerId: string, path: string, name?: string, open?: boolean) =>
    invoke<string>('download_remote_access_file', {
      peerId,
      path,
      name: name ?? null,
      open: open ?? false,
    }),
  downloadRemoteAccessFileTo: (
    peerId: string,
    path: string,
    target: string,
    name?: string,
    size?: number,
  ) =>
    invoke<string>('download_remote_access_file_to', {
      peerId,
      path,
      target,
      name: name ?? null,
      size: size ?? null,
    }),
  openRemoteAccessFile: (
    peerId: string,
    path: string,
    name: string,
    open: boolean,
    size: number,
    modified: number,
  ) =>
    invoke<string>('open_remote_access_file', {
      peerId,
      path,
      name,
      open,
      size,
      modified,
    }),
  downloadRemoteAccessSelection: (peerId: string, items: RemoteSelectionItem[]) =>
    invoke<string>('download_remote_access_selection', { peerId, items }),
  prepareRemoteDrag: (peerId: string, items: RemoteSelectionItem[]) =>
    invoke<string[]>('prepare_remote_drag', { peerId, items }),
  startRemoteDownload: (peerId: string, path: string, name?: string) =>
    invoke<string>('start_remote_download', { peerId, path, name: name ?? null }),
  startRemoteSelectionDownload: (peerId: string, items: RemoteSelectionItem[]) =>
    invoke<number>('start_remote_selection_download', { peerId, items }),
  pauseRemoteDownload: (id: string) => invoke<void>('pause_remote_download', { id }),
  resumeRemoteDownload: (id: string) => invoke<void>('resume_remote_download', { id }),
  cancelRemoteDownload: (id: string) => invoke<void>('cancel_remote_download', { id }),
  pauseSharedDownload: (id: string) => invoke<void>('pause_shared_download', { id }),
  resumeSharedDownload: (id: string) => invoke<void>('resume_shared_download', { id }),
  cancelSharedDownload: (id: string) => invoke<void>('cancel_shared_download', { id }),
  listLocalFolders: (path?: string | null) =>
    invoke<RemoteEntry[]>('list_local_folders', { path: path ?? null }),
  listLocalEntries: (path?: string | null) =>
    invoke<RemoteEntry[]>('list_local_entries', { path: path ?? null }),
  uploadLocalFileToRemote: (
    peerId: string,
    targetDir: string,
    localPath: string,
    relPath: string,
  ) =>
    invoke<void>('upload_local_file_to_remote', {
      peerId,
      targetDir,
      localPath,
      relPath,
    }),
  cancelReceive: (id: string, peerId: string) =>
    invoke<void>('cancel_receive', { id, peerId }),
  cancelSends: (ids: string[], peerId: string) =>
    invoke<void>('cancel_sends', { ids, peerId }),
  cancelReceiveBatch: (batchId: string, peerId: string) =>
    invoke<void>('cancel_receive_batch', { batchId, peerId }),
  setSendBatchPaused: (batchId: string, paused: boolean) =>
    invoke<void>('set_send_batch_paused', { batchId, paused }),
  cancelSendBatch: (batchId: string, peerId: string) =>
    invoke<void>('cancel_send_batch', { batchId, peerId }),
  retrySendBatch: (batchId: string) => invoke<void>('retry_send_batch', { batchId }),
  retryReceiveBatch: (batchId: string, peerId: string) =>
    invoke<void>('retry_receive_batch', { batchId, peerId }),
  downloadFile: (path: string) => invoke<string>('download_file', { path }),
  saveFileAs: (source: string, target: string) =>
    invoke<string>('save_file_as', { source, target }),
  saveClipboardImage: (dataUrl: string, peerId: string, peerName: string) =>
    invoke<string>('save_clipboard_image', { dataUrl, peerId, peerName }),
  startScreenshot: () =>
    invoke<{ path: string; width: number; height: number }>('start_screenshot'),
  screenshotCapture: () =>
    invoke<{ path: string; width: number; height: number } | null>('screenshot_capture'),
  finishScreenshot: (rect: { x: number; y: number; width: number; height: number }) =>
    invoke<string>('finish_screenshot', { rect }),
  cancelScreenshot: () => invoke<void>('cancel_screenshot'),
  disableWindowTransitions: () => invoke<void>('disable_window_transitions'),
  favoriteScreenshot: (
    rect: { x: number; y: number; width: number; height: number },
    title: string,
  ) => invoke<void>('favorite_screenshot', { rect, title }),
  pinScreenshot: (rect: { x: number; y: number; width: number; height: number }) =>
    invoke<{ path: string; x: number; y: number; width: number; height: number }>(
      'pin_screenshot',
      { rect },
    ),
  saveRichHtmlFile: (html: string) =>
    invoke<string>('save_rich_html_file', { html }),
  saveTextNote: (text: string) =>
    invoke<string>('save_text_note', { text }),
  fileExists: (path: string) =>
    invoke<boolean>('file_exists', { path }).catch(() => false),
  fileSize: (path: string) => invoke<number | null>('file_size', { path }),
  inspectFiles: (paths: string[]) => invoke<FileMeta[]>('inspect_files', { paths }),
  expandDropPaths: (paths: string[]) =>
    invoke<{ paths: string[]; relPaths: string[] }>('expand_drop_paths', { paths }),
  takeDropBatch: (token: string, offset: number, limit: number) =>
    invoke<DropBatchSlice | null>('take_drop_batch', { token, offset, limit }),
  discardDropBatch: (token: string) => invoke<void>('discard_drop_batch', { token }),
  peekDropBatch: (token: string, limit: number) =>
    invoke<string[]>('peek_drop_batch', { token, limit }),
  cancelDropBatch: (token: string) => invoke<void>('cancel_drop_batch', { token }),
  sendDropBatch: (peerId: string, token: string) =>
    invoke<BulkSendResult>('send_drop_batch', { peerId, token }),
  prepareFileShare: (path: string) => invoke<string>('prepare_file_share', { path }),
  openUrl: (url: string) =>
    isAndroid
      ? Promise.resolve(window.open(url, '_blank', 'noopener,noreferrer'))
      : invoke<void>('open_url', { url }),
  getSelf: () => invoke<SelfInfo>('get_self'),
  getPeers: () => invoke<Peer[]>('get_peers'),
  getAppSummary: () => invoke<AppSummary>('get_app_summary'),
  getHistorySummaries: () => invoke<ChatMessage[]>('get_history_summaries'),
  getHistoryPage: (peerId: string, beforeId: string | null, limit: number) =>
    invoke<HistoryPage>('get_history_page', { peerId, beforeId, limit }),
  getUploadQueue: () => invoke<UploadQueueSnapshot>('get_upload_queue'),
  getBatchSummaries: (batchIds: string[]) =>
    invoke<BatchSummary[]>('get_batch_summaries', { batchIds }),
  fetchLinkPreview: (url: string) => invoke<LinkPreview | null>('fetch_link_preview', { url }),
  sendText: (peerId: string, text: string, rich = false) =>
    invoke<ChatMessage>('send_text', { peerId, text, rich }),
  sendFiles: (peerId: string, paths: string[], relPaths?: (string | null)[]) =>
    invoke<SendFilesResult>('send_files', { peerId, paths, relPaths: relPaths ?? null }),
  setSendPaused: (id: string, paused: boolean) =>
    invoke<void>('set_send_paused', { id, paused }),
  retrySend: (id: string) => invoke<ChatMessage>('retry_send', { id }),
  retryReceive: (id: string) => invoke<ChatMessage>('retry_receive', { id }),
  scanFileStatuses: () => invoke<ChatMessage[]>('scan_file_statuses'),
  setReceivePaused: (id: string, paused: boolean) =>
    invoke<void>('set_receive_paused', { id, paused }),
  setReceiveBatchPaused: (batchId: string, peerId: string, paused: boolean) =>
    invoke<void>('set_receive_batch_paused', { batchId, peerId, paused }),
  revealInFolder: (path: string) => invoke<void>('reveal_in_folder', { path }),
  openPath: (path: string) => invoke<void>('open_path', { path }),
  ensureReceiveWorkspace: () => invoke<void>('ensure_receive_workspace'),
  cleanupDragStaging: (paths: string[]) => invoke<void>('cleanup_drag_staging', { paths }),
  copyFilesToClipboard: (paths: string[]) => invoke<void>('copy_files_to_clipboard', { paths }),
  clearReceiveTmp: () => invoke<void>('clear_receive_tmp'),
  startNativeDrag: (paths: string[] | string, onDragEnd?: (result: DragResult) => void) =>
    startDrag(
      {
        item: Array.isArray(paths) ? paths : [paths],
        icon: '',
        mode: 'copy',
      },
      onDragEnd ? (payload) => onDragEnd(payload.result) : undefined,
    ),
  checkUpdate: () => invoke<PcUpdateInfo | null>('check_update'),
  installUpdate: (info: PcUpdateInfo) => invoke<void>('install_update', { info }),
  isStoreBuild: () => invoke<boolean>('is_store_build'),
  i18nLoad: () => invoke<I18nPayload>('i18n_load'),
  i18nSetLang: (lang: string) => invoke<void>('i18n_set_lang', { lang }),
  i18nUpsertRow: (row: I18nRow) => invoke<void>('i18n_upsert_row', { row }),
  i18nDeleteRow: (key: string) => invoke<void>('i18n_delete_row', { key }),
  i18nImport: (path: string) => invoke<I18nImportResult>('i18n_import', { path }),
  i18nExport: (path: string) => invoke<void>('i18n_export', { path }),
  i18nOpenDir: () => invoke<void>('i18n_open_dir'),
  dataUsage: () => invoke<DataUsage>('data_usage'),
  exportData: (
    target: string,
    options: ExportOptions,
    localStorage: Record<string, string>,
  ) => invoke<ExportResult>('export_data', { target, options, localStorage }),
  previewImport: (path: string) => invoke<ImportPreview>('preview_import', { path }),
  importData: (
    path: string,
    password: string | null,
    mode: 'replace' | 'merge',
    localStorage: Record<string, string>,
  ) => invoke<ImportResult>('import_data', { path, password, mode, localStorage }),
  listBackups: () => invoke<BackupInfo[]>('list_backups'),
  restoreBackup: (name: string, localStorage: Record<string, string>) =>
    invoke<ImportResult>('restore_backup', { name, localStorage }),
  restartApp: () => invoke<void>('restart_app'),
}

/**
 * 分片批量检查文件元信息：上万路径时拆成每批 500 条的 IPC，避免单次超大 payload
 * 阻塞后端 spawn_blocking。返回结果与输入路径一一对应（保序）；
 * isAlive 返回 false 时立即中止，适合组件卸载/依赖变化时取消。
 */
export async function inspectFilesChunked(
  paths: string[],
  isAlive?: () => boolean,
  onProgress?: (processed: number, bytes: number, total: number) => void,
): Promise<FileMeta[]> {
  const CHUNK = 500
  const total = Math.ceil(paths.length / CHUNK)
  if (total === 0) return []
  const results: FileMeta[][] = new Array(total)
  const workers = Math.min(3, total)
  let cursor = 0
  let processed = 0
  let bytes = 0
  const worker = async () => {
    while (isAlive ? isAlive() : true) {
      const index = cursor++
      if (index >= total) break
      const chunk = paths.slice(index * CHUNK, (index + 1) * CHUNK)
      const metas = await api.inspectFiles(chunk).catch(() => [])
      results[index] = metas
      processed += chunk.length
      bytes += metas.reduce((sum, meta) => sum + meta.size, 0)
      onProgress?.(processed, bytes, paths.length)
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return results.flatMap((batch) => batch ?? [])
}

interface DropBatchSlice {
  paths: string[]
  relPaths: string[]
  total: number
  done: boolean
}

/** 单片 IPC 携带的路径数：足够大以减少往返，又不让单次载荷撑爆序列化 */
const DROP_SLICE_SIZE = 1000

/** 按 token 分片拉取外部拖入的路径，每片之间让出事件循环，保证界面持续可绘制 */
export async function collectDropBatch(
  token: string,
  onProgress?: (processed: number, total: number) => void,
): Promise<{ paths: string[]; relPaths: string[] }> {
  const paths: string[] = []
  const relPaths: string[] = []
  let offset = 0
  for (;;) {
    const slice = await api.takeDropBatch(token, offset, DROP_SLICE_SIZE)
    if (!slice) break
    // 循环写入而不是展开参数：几万条时 push(...spread) 会超出调用栈参数上限
    for (const path of slice.paths) paths.push(path)
    for (const rel of slice.relPaths) relPaths.push(rel)
    offset += slice.paths.length
    onProgress?.(offset, slice.total)
    if (slice.done || slice.paths.length === 0) break
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  return { paths, relPaths }
}
