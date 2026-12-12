import type {
  BatchSummary,
  BatchUploadMessage,
  ChatMessage,
  ConversationTarget,
  Peer,
  SuperBatchUploadMessage,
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

/** 批量合并消息：一次建索引、一次排序，避免逐条 mergeMessage 的重复扫描 */
export function mergeMessages(
  existing: ChatMessage[] | undefined,
  incoming: ChatMessage[],
): ChatMessage[] {
  if (incoming.length === 0) return existing ?? []
  const map = new Map<string, ChatMessage>()
  for (const message of existing ?? []) map.set(message.id, message)
  for (const message of incoming) {
    const current = map.get(message.id)
    map.set(message.id, current ? { ...current, ...message } : message)
  }
  const list = Array.from(map.values())
  list.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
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
function isStandaloneSmallFile(
  message: ChatMessage | BatchUploadMessage | SuperBatchUploadMessage,
): message is ChatMessage {
  return (
    message.kind === 'file' &&
    !isLargeFileMessage(message) &&
    message.status !== 'confirm' &&
    !message.batchId
  )
}

/** 把同一批次的消息包装成一条“批量上传”展示消息，明细由摘要提供 */
export function groupFileMessages(
  messages: ChatMessage[],
  batchSummaries: Record<string, BatchSummary> = {},
): Array<ChatMessage | BatchUploadMessage | SuperBatchUploadMessage> {
  const groups: Array<ChatMessage | BatchUploadMessage | SuperBatchUploadMessage> = []
  const seenBatches = new Set<string>()
  /** 已建卡的超级批量会话：同一会话只出一张卡片 */
  const seenSuperBatches = new Set<string>()

  for (const message of messages) {
    // 超级批量上传（>1000 个文件）：整次会话聚合成一张独立卡片，
    // 与普通批量（batch）卡片彻底分开，不再进入下面的批次宫格逻辑
    const superBatchId = message.superBatchId
    if (message.kind === 'file' && superBatchId && message.status !== 'confirm') {
      if (seenSuperBatches.has(superBatchId)) continue
      seenSuperBatches.add(superBatchId)
      const all = messages.filter(
        (item) => item.kind === 'file' && item.superBatchId === superBatchId,
      )
      all.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
      groups.push({
        id: `super-batch:${superBatchId}`,
        kind: 'super-batch',
        superBatchId,
        batchName: all.find((file) => file.batchName)?.batchName ?? null,
        peerId: all[0].peerId,
        peerName: all[0].peerName,
        direction: all[0].direction,
        ts: all[0].ts,
        seq: all[0].seq,
        senderTs: all[0].senderTs,
        total: all.length,
        done: all.filter((file) => file.status === 'done').length,
        failed: all.filter((file) => file.status === 'failed').length,
        totalBytes: all.reduce((sum, file) => sum + (file.fileSize ?? 0), 0),
        previewFiles: all.slice(0, 40),
      })
      continue
    }

    if (
      message.kind !== 'file' ||
      isLargeFileMessage(message) ||
      message.status === 'confirm'
    ) {
      groups.push(message)
      continue
    }

    const batchId = message.batchId
    if (!batchId) {
      groups.push(message)
      continue
    }
    if (seenBatches.has(batchId)) continue

    const summary = batchSummaries[batchId]
    // 摘要缺失时从当前可见消息自动组合，清空记录/刷新后仍能保持宫格
    const sameBatch = messages.filter(
      (item) =>
        item.batchId === batchId &&
        item.kind === 'file' &&
        item.status !== 'confirm' &&
        !isLargeFileMessage(item),
    )
    // 历史批次可能仍把大文件并入同一批次：展示时剔除，避免宫格与单文件卡片重复
    const summaryFiles = summary
      ? summary.previewFiles.filter((file) => !isLargeFileMessage(file))
      : []
    const largeCount = (summary?.previewFiles.length ?? 0) - summaryFiles.length
    const largeDone = summary
      ? summary.previewFiles.filter(
          (file) => isLargeFileMessage(file) && file.status === 'done',
        ).length
      : 0
    const previewFiles = (() => {
      // 摘要可能落后于实时进度：当前已加载的消息优先，摘要只补充本页之外的文件
      const merged = new Map<string, ChatMessage>()
      for (const file of summaryFiles) merged.set(file.id, file)
      for (const file of sameBatch) merged.set(file.id, file)
      return Array.from(merged.values())
        .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.ts - b.ts)
        .slice(0, 40)
    })()
    // 发送端会把批次总数随文件下发：收齐之前也能显示「已接收 x / 总数」。
    // 整批都结束了就忽略下发总数，避免删掉个别文件后又变回「正在接收」
    const active = sameBatch.some(
      (file) => file.status !== 'done' && file.status !== 'failed',
    )
    const announced = active
      ? sameBatch.reduce((max, file) => Math.max(max, file.batchTotal ?? 0), 0)
      : 0
    const total = Math.max(
      sameBatch.length,
      announced,
      summary ? Math.max(1, summary.total - largeCount) : 0,
    )
    if (total <= 1 || previewFiles.length === 0) {
      groups.push(message)
      continue
    }
    seenBatches.add(batchId)

    const first = previewFiles[0] ?? message
    // 完成数按整批统计，避免预览文件被截断后停在 40
    const done = Math.max(
      Math.max(0, (summary?.done ?? 0) - largeDone),
      sameBatch.filter((file) => file.status === 'done').length,
    )
    const failed = Math.max(
      summary?.failed ?? 0,
      sameBatch.filter((file) => file.status === 'failed').length,
    )
    const batchName =
      summary?.batchName ??
      previewFiles.find((file) => file.batchName)?.batchName ??
      null
    groups.push({
      id: `batch:${batchId}`,
      kind: 'batch',
      batchId,
      batchName,
      peerId: first.peerId,
      peerName: first.peerName,
      direction: first.direction,
      ts: first.ts,
      seq: first.seq,
      senderTs: first.senderTs,
      total,
      done,
      failed,
      previewFiles,
    })
  }

  // 连续发送的单个小文件没有批次号：聊天页按“相邻 + 时间窗”聚合成宫格
  const clustered: Array<ChatMessage | BatchUploadMessage | SuperBatchUploadMessage> = []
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
