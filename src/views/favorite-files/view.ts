import { groupFilesByBatch } from '../../lib/conversations'
import { fileKind } from '../../lib/format'
import type { BatchFavorite, ChatMessage, Note } from '../../types'
import { noteColor } from './helpers'
import type { FavoriteColorFilter, FavoriteFileGroup, FavoriteMode } from './types'

interface GetFavoriteFilesViewArgs {
  files: ChatMessage[]
  batchFavorites: BatchFavorite[]
  notes: Note[]
  mode: FavoriteMode
  colorFilter: FavoriteColorFilter
}

export function getFavoriteFilesView({
  files,
  batchFavorites,
  notes,
  mode,
  colorFilter,
}: GetFavoriteFilesViewArgs) {
  const fileMessages = files.filter((file) => file.kind !== 'text')
  /** 收藏页分组视图：批次收藏一条记录一组，旧数据仍按消息聚合 */
  const fileGroups: FavoriteFileGroup[] = [
    ...batchFavorites.map((record) => ({
      key: `batch:${record.batchId}`,
      batchId: record.batchId,
      total: record.total,
      totalSize: record.totalBytes,
      files: record.previewFiles.map(
        (file): ChatMessage => ({
          id: file.id,
          peerId: record.peerId,
          peerName: record.peerName,
          direction: record.direction,
          kind: 'file',
          fileName: file.fileName,
          fileSize: file.fileSize,
          filePath: file.filePath,
          status: file.status as ChatMessage['status'],
          ts: file.ts,
          seq: file.seq,
          senderTs: record.senderTs,
          favorited: true,
          batchId: record.batchId,
          batchName: record.batchName,
        }),
      ),
    })),
    ...groupFilesByBatch(fileMessages).map((group) => ({
      key: group[0].id,
      files: group,
      total: group.length,
    })),
  ]
  const fileCount =
    files.length + batchFavorites.reduce((sum, record) => sum + record.total, 0)
  const paths = [
    ...fileMessages.map((file) => file.filePath),
    ...batchFavorites.flatMap((record) => record.previewFiles.map((file) => file.filePath)),
  ].filter((path): path is string => Boolean(path))
  const imagePaths = fileGroups
    .flatMap((group) => group.files)
    .filter((file) => file.filePath && fileKind(file.fileName) === 'image')
    .map((file) => file.filePath as string)
  const visibleNotes = colorFilter === 'all' ? notes : notes.filter((note) => noteColor(note) === colorFilter)
  const count = mode === 'files' ? fileCount : notes.length
  /** 一键删除的当前目标数量：文件含批次总数，便签取当前筛选结果 */
  const clearCount = mode === 'files' ? fileCount : visibleNotes.length

  return {
    fileMessages,
    fileGroups,
    fileCount,
    paths,
    imagePaths,
    visibleNotes,
    count,
    clearCount,
  }
}
