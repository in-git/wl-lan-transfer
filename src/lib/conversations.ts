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

/** 批量合并消息：一次建索引，纯状态更新不重排，避免上万条每次全量排序 */
export function mergeMessages(
  existing: ChatMessage[] | undefined,
  incoming: ChatMessage[],
): ChatMessage[] {
  if (incoming.length === 0) return existing ?? []
  // 尾部追加快速路径：seq 严格大于末尾说明都是新消息，不可能与已有消息重复，直接拼接
  if (existing && existing.length > 0) {
    let previousSeq = existing[existing.length - 1].seq ?? 0
    let appendable = previousSeq > 0
    for (const message of incoming) {
      const seq = message.seq ?? 0
      if (seq <= previousSeq) {
        appendable = false
        break
      }
      previousSeq = seq
    }
    if (appendable) return [...existing, ...incoming]
  }
  const list = existing ? [...existing] : []
  const index = new Map<string, number>()
  list.forEach((message, position) => index.set(message.id, position))
  let appended = false
  for (const message of incoming) {
    const position = index.get(message.id)
    if (position === undefined) {
      index.set(message.id, list.length)
      list.push(message)
      appended = true
      continue
    }
    list[position] = { ...list[position], ...message }
  }
  // 已有消息只更新字段、位置不变；只有新增消息才需要重新排序
  if (appended) list.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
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

/** 聊天页连续单个小文件的聚合时间窗：超过该间隔视为两次独立发送 */
export const SEQUENTIAL_FILE_WINDOW_MS = 60_000

/** 未带批次号的小文件：聊天页可把连续发送的它们聚合成宫格 */
function isStandaloneSmallFile(message: ChatMessage | BatchUploadMessage): message is ChatMessage {
  return (
    message.kind === 'file' &&
    !isLargeFileMessage(message) &&
    message.status !== 'confirm' &&
    !message.batchId
  )
}

const BULK_ANCHOR_PREFIX = 'bulk-anchor:'

export function bulkAnchorId(batchId: string): string {
  return `${BULK_ANCHOR_PREFIX}${batchId}`
}

export function isBulkAnchorMessage(message: { id: string }): boolean {
  return message.id.startsWith(BULK_ANCHOR_PREFIX)
}

/** 把同一批次的消息包装成一条“批量上传”展示消息，明细由摘要提供 */
export function groupFileMessages(
  messages: ChatMessage[],
  batchSummaries: Record<string, BatchSummary> = {},
): Array<ChatMessage | BatchUploadMessage> {
  const groups: Array<ChatMessage | BatchUploadMessage> = []
  const seenBatches = new Set<string>()
  // 批次有摘要但消息表暂无对应消息（bulk 不生成预览文件 / 实时摘要先到）时补一条纯元信息占位
  const knownBatchIds = new Set<string>()
  for (const item of messages) {
    if (item.batchId) knownBatchIds.add(item.batchId)
  }
  const syntheticAnchors: ChatMessage[] = []
  for (const summary of Object.values(batchSummaries)) {
    if (!summary.batchId || knownBatchIds.has(summary.batchId)) continue
    syntheticAnchors.push({
      id: bulkAnchorId(summary.batchId),
      peerId: summary.peerId ?? '',
      peerName: summary.peerName ?? '',
      direction: summary.direction ?? 'out',
      kind: 'file',
      ts: summary.ts ?? 0,
      seq: summary.seq ?? 0,
      senderTs: summary.senderTs ?? summary.ts ?? 0,
      status: 'done',
      batchId: summary.batchId,
      batchName: summary.batchName ?? null,
      batchTotal: summary.total,
    })
  }
  const effectiveMessages =
    syntheticAnchors.length > 0
      ? [...messages, ...syntheticAnchors].sort(
          (a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts,
        )
      : messages
  // 一次预扫描按批次分桶，替代此前每个批次都 messages.filter 一遍的 O(批次×消息)
  const byBatch = new Map<string, ChatMessage[]>()
  for (const item of messages) {
    if (item.kind !== 'file' || item.status === 'confirm' || !item.batchId) continue
    let bucket = byBatch.get(item.batchId)
    if (!bucket) {
      bucket = []
      byBatch.set(item.batchId, bucket)
    }
    bucket.push(item)
  }

  for (const message of effectiveMessages) {
    if (message.kind !== 'file' || message.status === 'confirm') {
      groups.push(message)
      continue
    }

    const batchId = message.batchId
    // 普通大文件（无批次号）仍单独展示为消息卡片；批次内的大文件统一并进宫格
    if (!batchId) {
      groups.push(message)
      continue
    }
    if (seenBatches.has(batchId)) continue

    const summary = batchSummaries[batchId]
    // 摘要缺失时从当前可见消息自动组合，清空记录/刷新后仍能保持宫格
    const sameBatch = byBatch.get(batchId) ?? []
    // 单遍历统计批次状态，替代多次 filter/reduce/some；
    // 已有后端摘要（bulk 批次）时直接采用摘要计数，不再遍历整批消息
    let active = false
    let incoming = false
    let announcedMax = 0
    let doneKnown = 0
    let failedKnown = 0
    let canceledKnown = 0
    let missingKnown = 0
    let abandonedKnown = 0
    let pausedKnown = 0
    let networkPausedKnown = 0
    if (summary) {
      incoming = summary.direction
        ? summary.direction === 'in'
        : summary.previewFiles[0]?.direction === 'in'
      announcedMax = summary.total
      active = true
    } else {
      for (const file of sameBatch) {
        if (
          file.status !== 'done' && file.status !== 'failed' &&
          file.status !== 'missing' && file.status !== 'abandoned' &&
          file.status !== 'canceled'
        ) {
          active = true
        }
        if (file.direction === 'in') incoming = true
        if (file.batchTotal) announcedMax = Math.max(announcedMax, file.batchTotal)
        switch (file.status) {
          case 'done': doneKnown += 1; break
          case 'failed': failedKnown += 1; break
          case 'canceled': canceledKnown += 1; break
          case 'missing': missingKnown += 1; break
          case 'abandoned': abandonedKnown += 1; break
          case 'paused':
            if (file.pauseReason === 'network') networkPausedKnown += 1
            else pausedKnown += 1
            break
        }
      }
    }
    const summaryFiles = summary ? summary.previewFiles : []
    const previewFiles = (() => {
      // 摘要可能落后于实时进度：当前已加载的消息优先，摘要只补充本页之外的文件
      const merged = new Map<string, ChatMessage>()
      for (const file of summaryFiles) {
        if (!isBulkAnchorMessage(file)) merged.set(file.id, file)
      }
      for (const file of sameBatch) {
        if (!isBulkAnchorMessage(file)) merged.set(file.id, file)
      }
      return Array.from(merged.values())
        .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
        .slice(0, 40)
    })()
    // 对账后的摘要已判定整批结束：即使本页消息状态过期，也不再按下发总数撑大 total
    const settled = summary
      ? (summary.done ?? 0) + (summary.failed ?? 0) + (summary.missing ?? 0) +
        (summary.abandoned ?? 0) + (summary.canceled ?? 0) >= summary.total
      : false
    const retrying = Boolean(summary?.retrying)
    // 发送端下发总数让收齐前也能显示进度；整批结束后忽略，避免删文件后又变「正在接收」
    const announced = incoming || retrying || (active && !settled) ? announcedMax : 0
    const total = Math.max(
      sameBatch.length,
      announced,
      summary ? Math.max(1, summary.total) : 0,
    )
    if (total <= 1 || (previewFiles.length === 0 && !summary)) {
      groups.push(message)
      continue
    }
    seenBatches.add(batchId)

    const first = previewFiles[0] ?? message
    // 完成数按整批统计，避免预览文件被截断后停在 40
    const done = Math.max(summary?.done ?? 0, doneKnown)
    const failed = Math.max(summary?.failed ?? 0, failedKnown)
    const canceled = Math.max(summary?.canceled ?? 0, canceledKnown)
    const missing = Math.max(summary?.missing ?? 0, missingKnown)
    const abandoned = Math.max(summary?.abandoned ?? 0, abandonedKnown)
    const paused = Math.max(summary?.paused ?? 0, pausedKnown)
    const networkPaused = Math.max(summary?.networkPaused ?? 0, networkPausedKnown)
    // 摘要可能落后于实时事件，两侧都统计后取较大值，避免总大小被旧快照改小
    const totalBytes = Math.max(
      summary?.totalBytes ?? 0,
      sameBatch.reduce((sum, file) => sum + (file.fileSize ?? 0), 0),
    )
    const batchName =
      summary?.batchName ??
      previewFiles.find((file) => file.batchName)?.batchName ??
      null
    const peerId = summary?.peerId || first.peerId
    const peerName = summary?.peerName || first.peerName
    const direction = summary?.direction || first.direction
    const ts = summary?.ts || first.ts
    const seq = summary?.seq || first.seq
    const senderTs = summary?.senderTs || first.senderTs
    groups.push({
      id: `batch:${batchId}`,
      kind: 'batch',
      batchId,
      batchName,
      peerId,
      peerName,
      direction,
      ts,
      seq,
      senderTs,
      total,
      done,
      failed,
      canceled,
      missing,
      abandoned,
      paused,
      networkPaused,
      totalBytes,
      retrying,
      scanning: Boolean(summary?.scanning),
      elapsedMs: summary?.elapsedMs,
      previewFiles,
    })
  }

  // 连续发送的单个小文件没有批次号：聊天页按“相邻 + 时间窗”聚合成宫格
  const clustered: Array<ChatMessage | BatchUploadMessage> = []
  let pending: ChatMessage[] = []
  const flush = () => {
    if (pending.length === 0) return
    if (pending.length === 1) {
      clustered.push(pending[0])
    } else {
      const first = pending[0]
      clustered.push({
        id: `cluster:${first.id}`,
        kind: 'batch',
        batchId: '',
        cluster: true,
        batchName: null,
        peerId: first.peerId,
        peerName: first.peerName,
        direction: first.direction,
        ts: first.ts,
        seq: first.seq,
        senderTs: first.senderTs,
        total: pending.length,
        done: pending.filter((file) => file.status === 'done').length,
        totalBytes: pending.reduce((sum, file) => sum + (file.fileSize ?? 0), 0),
        previewFiles: pending,
      })
    }
    pending = []
  }
  for (const group of groups) {
    if (!isStandaloneSmallFile(group)) {
      flush()
      clustered.push(group)
      continue
    }
    const previous = pending[pending.length - 1]
    if (
      previous &&
      (previous.peerId !== group.peerId ||
        previous.direction !== group.direction ||
        group.ts - previous.ts > SEQUENTIAL_FILE_WINDOW_MS)
    ) {
      flush()
    }
    pending.push(group)
  }
  flush()
  return clustered
}

/** 收藏文件按真实批次号聚合；连续单文件不合并，保持一条一个 */
export function groupFilesByBatch(messages: ChatMessage[]): ChatMessage[][] {
  const groups: ChatMessage[][] = []
  for (const message of messages) {
    if (message.kind !== 'file') continue
    const group = groups[groups.length - 1]
    const prev = group ? group[group.length - 1] : undefined
    const sameBatch = Boolean(message.batchId) && prev?.batchId === message.batchId
    if (group && sameBatch) group.push(message)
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
