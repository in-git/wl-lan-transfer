import type { BatchUploadMessage, ChatMessage } from '../../../types'
import type { BatchRecvState } from './types'

interface FileGroupViewArgs {
  batch: BatchUploadMessage
  files: ChatMessage[]
  selfName: string
  missingFiles: Set<string>
  batchFavorited: boolean
  peerOnline?: boolean
}

export function getFileGroupView({
  batch,
  files,
  selfName,
  missingFiles,
  batchFavorited,
  peerOnline = true,
}: FileGroupViewArgs) {
  const first = files[0] ?? (batch as unknown as ChatMessage)
  /** 本卡片的操作锁 key：同一批内所有按钮共用锁，避免并发触发 */
  const lockKey = (action: string) => `file-group:${batch.batchId ?? first.id}:${action}`
  const isOut = first.direction === 'out'
  const displayName = isOut ? selfName : first.peerName
  // 超过 9 个时前 8 格展示预览文件，第 9 格换成未展示文件汇总块
  const hasOverflow = batch.total > 9
  const tiles = files.slice(0, hasOverflow ? 8 : 9)
  const overflowFiles = hasOverflow ? files.slice(8, 11) : []
  const extra = Math.max(0, batch.total - 11)
  // 批次总大小：优先用按整批统计的字节数，缺失时回退到预览文件的累计值
  const sizeTotal =
    batch.totalBytes || files.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)
  const done = batch.done ?? files.filter((file) => file.status === 'done').length
  const missingCount = files.filter(
    (file) => file.filePath && missingFiles.has(file.filePath),
  ).length
  const allFavorited =
    batch.cluster || !batch.batchId ? files.every((file) => file.favorited) : batchFavorited
  const hasOutgoing =
    (batch.direction ?? first.direction) === 'out' ||
    files.some((file) => file.direction === 'out')
  // 批量文件所在目录：批量接收时即批次文件夹；发送时取第一个文件的来源目录
  const folderPath = (() => {
    const file = files.find((item) => item.filePath && !missingFiles.has(item.filePath))
    if (!file?.filePath) return null
    return file.filePath.replace(/[\\/][^\\/]*$/, '')
  })()

  const failed = batch.failed ?? files.filter((file) => file.status === 'failed').length
  const doneFiles = batch.done ?? files.filter((file) => file.status === 'done').length
  const canceledFiles =
    batch.canceled ?? files.filter((file) => file.status === 'canceled').length
  const missingFilesByStatus =
    batch.missing ?? files.filter((file) => file.status === 'missing').length
  const abandonedFiles =
    batch.abandoned ?? files.filter((file) => file.status === 'abandoned').length
  // 整批已取消 / 剩余未完成文件全部取消：只显示已取消卡片。
  // missing / abandoned 也是终态，必须计入，否则个别文件丢失会让整批卡在传输中、取消按钮一直不消失。
  const canceledMode =
    isOut &&
    batch.total > 0 &&
    failed === 0 &&
    canceledFiles > 0 &&
    doneFiles + canceledFiles + missingFilesByStatus + abandonedFiles >= batch.total
  const receivingNow = files.some((file) => file.status === 'receiving')
  // 只有整批文件全部传完才切换九宫格；传输中、排队、暂停、失败、取消、重传中一律保留状态卡片
  const allDone = batch.total > 0 && doneFiles >= batch.total
  // 自动重传失败文件期间同样保持批次卡片
  const retrying = Boolean(batch.retrying)
  const batchInProgress = !batch.cluster && (retrying || !allDone)
  const pausedFiles =
    batch.paused ??
    files.filter((file) => file.status === 'paused' && file.pauseReason !== 'network').length
  const networkPausedFiles =
    batch.networkPaused ??
    files.filter((file) => file.status === 'paused' && file.pauseReason === 'network').length
  // 未完成文件全部暂停时即为暂停态：在途文件回执可能晚于批次暂停命令，
  // 此时不能因为还残留一个 receiving 状态就继续转圈、继续动进度
  const settledFiles =
    doneFiles + failed + canceledFiles + missingFilesByStatus + abandonedFiles
  const unfinishedFiles = Math.max(0, batch.total - settledFiles)
  // 整批进入终态（无扫描 / 重传，且所有文件均为终态）
  const batchSettled =
    batch.total > 0 &&
    settledFiles >= batch.total &&
    !batch.scanning &&
    !retrying
  const allPaused =
    unfinishedFiles > 0 && pausedFiles + networkPausedFiles >= unfinishedFiles
  /** 接收卡片状态：进行中优先于失败统计，避免传输途中误报 */
  const batchPaused = pausedFiles > 0 && (allPaused || !receivingNow)
  const baseRecvState: BatchRecvState = batchPaused
    ? 'paused'
    : receivingNow
      ? 'receiving'
      : networkPausedFiles > 0
        ? 'waiting'
        : retrying
          ? 'receiving'
          : failed > 0
            ? doneFiles > 0
              ? 'partial'
              : 'failed'
            : files.some((file) => file.status === 'pending' || file.status === 'confirm')
              ? 'waiting'
              : batch.total > 0 && doneFiles >= batch.total
                ? 'done'
                : // 预览只截取前 40 个文件：预览全部完成但整批尚未收齐时，
                  // 剩余文件的状态不在预览里，不能据此误报“传输失败”
                  'receiving'
  // 对方已掉线：收发双方进行中的批次（传输中 / 等待 / 断线暂停）都按暂停态展示
  const batchRecvState: BatchRecvState =
    !peerOnline && (baseRecvState === 'receiving' || baseRecvState === 'waiting')
      ? 'paused'
      : baseRecvState
  return {
    first,
    lockKey,
    isOut,
    displayName,
    hasOverflow,
    tiles,
    overflowFiles,
    extra,
    sizeTotal,
    done,
    missingCount,
    allFavorited,
    hasOutgoing,
    folderPath,
    failed,
    doneFiles,
    canceledFiles,
    canceledMode,
    receivingNow,
    allDone,
    batchSettled,
    retrying,
    batchInProgress,
    pausedFiles,
    networkPausedFiles,
    batchPaused,
    batchRecvState,
  }
}
