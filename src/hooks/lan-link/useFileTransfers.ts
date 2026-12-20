import {
  useCallback,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'

import { t } from '../../i18n'
import { api, inspectFilesChunked } from '../../lib/api'
import { isShadowPeer, shadowMessage } from '../../lib/shadowPeers'
import type {
  BatchSendState,
  BatchSummary,
  ChatMessage,
  Peer,
} from '../../types'

/** 一次发送/拖入超过该文件数（>5）时进入批量模式，聊天页只显示一张批次卡片 */
const BATCH_SEND_DIALOG_THRESHOLD = 5

/** 发送入口的附加信息：viaDrop 只标记来源；relPaths 与 paths 对应，接收端据此镜像目录结构 */
interface SendFilesOptions {
  viaDrop?: boolean
  relPaths?: (string | null)[]
  /** 加入待发送区时已扫描过的文件信息，发送前直接复用，避免重复 inspect */
  knownFiles?: { path: string; size?: number }[]
  /** 拖入时预建的批量会话：复用它，避免弹窗延后或重复弹出 */
  existingSessionId?: string
}

interface FileTransfersDeps {
  showToast: (text: string) => void
  peersRef: MutableRefObject<Peer[]>
  activeRef: MutableRefObject<string | null>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  upsertMessage: (message: ChatMessage) => void
  upsertSnapshots: (messages: ChatMessage[]) => void
  /** bulk 批次摘要写入（applyBatchSummary） */
  applyBatchSummary: (summary: BatchSummary) => void
  appendShadowMessage: (message: ChatMessage) => void
  shadowName: (peerId: string) => string
  /** 立即从界面移除整批卡片，返回撤销函数：先处理 UI，再等待后端结果 */
  dismissBatch: (batchId: string, peerId: string) => () => void
  trustLevelOf: (peerId: string) => number
  requestFileSendConfirm: (
    peerId: string,
    peerName: string,
    paths: string[],
  ) => Promise<boolean>
  batchSessionsRef: MutableRefObject<BatchSendState[]>
  setBatchSessions: Dispatch<SetStateAction<BatchSendState[]>>
  batchAbortRef: MutableRefObject<Set<string>>
  batchDismissedRef: MutableRefObject<Set<string>>
  preparingDropTokensRef: MutableRefObject<Map<string, string>>
  nextSessionId: () => string
  dropBatchSession: (sessionId: string) => void
  updateBatchSession: (
    sessionId: string,
    total: number,
    totalBytes: number,
    prepared?: number,
    preparedBytes?: number,
  ) => void
}

/** 文件/文本发送与重试：包含陌生设备确认、批量上传与 bulk 直发 */
export function useFileTransfers({
  showToast,
  peersRef,
  activeRef,
  byPeerRef,
  upsertMessage,
  upsertSnapshots,
  applyBatchSummary,
  appendShadowMessage,
  shadowName,
  dismissBatch,
  trustLevelOf,
  requestFileSendConfirm,
  batchSessionsRef,
  setBatchSessions,
  batchAbortRef,
  batchDismissedRef,
  preparingDropTokensRef,
  nextSessionId,
  dropBatchSession,
  updateBatchSession,
}: FileTransfersDeps) {
  const sendFilesTo = useCallback(
    async (peerId: string, paths: string[], options?: SendFilesOptions) => {
      if (paths.length === 0) return false
      if (isShadowPeer(peerId)) {
        if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
        const name = shadowName(peerId)
        const metas = await api.inspectFiles(paths)
        const valid = metas.filter((item) => item.exists)
        if (valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) return false
        for (const item of valid) {
          appendShadowMessage(
            shadowMessage(peerId, name, {
              kind: 'file',
              fileName: item.name,
              fileSize: item.size,
              filePath: item.path,
            }),
          )
        }
        return true
      }
      const isUnknownPeer = trustLevelOf(peerId) === 0
      if (isUnknownPeer) {
        // 陌生设备确认前不保留预建会话，避免批量上传模态框抢在确认框前出现
        if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
        const peer = peersRef.current.find((item) => item.id === peerId)
        const history = byPeerRef.current[peerId] ?? []
        const peerName =
          peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
        const approved = await requestFileSendConfirm(peerId, peerName, paths)
        if (!approved) return false
      }
      try {
        // 调用方未传会话时，复用同设备仍在准备中的会话，避免删旧建新导致弹窗闪一次；
        // 陌生设备确认通过后新建会话，再弹出批量上传模态框
        const existingSessionId = isUnknownPeer
          ? undefined
          : (options?.existingSessionId ??
            batchSessionsRef.current.find(
              (item) =>
                item.peerId === peerId &&
                item.preparing &&
                !batchDismissedRef.current.has(item.sessionId) &&
                !batchAbortRef.current.has(item.sessionId),
            )?.sessionId)
        // 待发送区已扫描过元信息：直接复用，发送前不再全量 inspect；size 为空表示加入时文件已失效
        const known = options?.knownFiles
        const reuseKnown = Boolean(known && known.length > 0)
        let validMetas: { path: string; size: number }[]
        if (reuseKnown) {
          const sizeByPath = new Map(
            (known ?? [])
              .filter((file) => file.size !== undefined)
              .map((file) => [file.path, file.size as number]),
          )
          validMetas = paths
            .filter((path) => sizeByPath.has(path))
            .map((path) => ({ path, size: sizeByPath.get(path) as number }))
        } else {
          // 直接发送路径同样分片 inspect，避免几十万路径一次 IPC 阻塞界面
          const metas = await inspectFilesChunked(paths, undefined, (processed, bytes, total) => {
            if (existingSessionId) {
              updateBatchSession(existingSessionId, total, bytes, processed, bytes)
            }
          })
          validMetas = metas
            .filter((item) => item.exists)
            .map((item) => ({ path: item.path, size: item.size }))
        }
        const valid = validMetas.map((item) => item.path)
        // 复用待发送区结果时，已被删除的文件由后端过滤，等发送后再统一提示
        if (!reuseKnown && valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) {
          if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
          if (reuseKnown) showToast(t('status.fileInvalid'))
          return false
        }
        // 有效路径对应的相对路径（拖入文件夹时保留目录结构）
        const relByPath = new Map(
          paths.map((path, index) => [path, options?.relPaths?.[index] ?? null]),
        )
        const relPaths = valid.map((path) => relByPath.get(path) ?? null)
        // 批量上传：拖入超过 50 时会话已在拖入瞬间预建，这里直接复用；否则此时才建
        const batch = valid.length > BATCH_SEND_DIALOG_THRESHOLD
        if (existingSessionId && batchAbortRef.current.has(existingSessionId)) {
          // 准备阶段用户已点取消
          dropBatchSession(existingSessionId)
          return false
        }
        if (existingSessionId && !batch) {
          // 预建后去重/失效导致数量掉到批量阈值以下
          dropBatchSession(existingSessionId)
        }
        const sessionId = batch ? existingSessionId ?? nextSessionId() : null
        if (batch && sessionId && !existingSessionId) {
          const peer = peersRef.current.find((item) => item.id === peerId)
          const history = byPeerRef.current[peerId] ?? []
          batchAbortRef.current.delete(sessionId)
          batchDismissedRef.current.delete(sessionId)
          setBatchSessions((prev) => [
            ...prev,
            {
              sessionId,
              peerId,
              peerName:
                peer?.nickname ??
                history[history.length - 1]?.peerName ??
                t('status.unknownDevice'),
              batchId: null,
              preparing: true,
              total: valid.length,
              totalBytes: validMetas.reduce((sum, item) => sum + item.size, 0),
            },
          ])
        }
        const result = await api.sendFiles(peerId, valid, relPaths)
        // 加入待发送区后文件被删除：后端已过滤掉失效文件，数量不一致时提示
        if (reuseKnown && result.total < paths.length) showToast(t('status.fileInvalid'))
        // 准备阶段点了取消：消息已创建，直接撤销本批次，不再进入传输
        if (batch && sessionId && batchAbortRef.current.has(sessionId)) {
          batchAbortRef.current.delete(sessionId)
          setBatchSessions((prev) => prev.filter((item) => item.sessionId !== sessionId))
          // 有批次号时走整批取消：接收端同步移除该批次的接收卡片；
          // 单个批量 invoke 替代逐条 cancel_receive（上万文件时是上万次 IPC）
          if (result.batchId) {
            // 事件可能已经把卡片带进聊天：等后端确认取消成功后再移除，失败则保留卡片
            try {
              await api.cancelSendBatch(result.batchId, peerId)
              dismissBatch(result.batchId, peerId)
            } catch {
              // 后端取消失败：保留卡片，让用户重试
            }
          } else {
            await api
              .cancelSends(
                result.preview.map((message) => message.id),
                peerId,
              )
              .catch(() => {})
          }
          return false
        }
        // 返回的是创建时快照（状态固定为 sending）；小文件可能在 invoke 返回前就已传完，
        // 用快照合并时不能把本地 done/failed 覆盖回 sending。
        upsertSnapshots(result.preview)
        // 每批独立更新：另一个批次正在展示时不会被覆盖
        if (batch && sessionId) {
          if (result.total === 0 || result.preview.length === 0) {
            setBatchSessions((prev) => prev.filter((item) => item.sessionId !== sessionId))
          } else {
            setBatchSessions((prev) =>
              prev.map((item) =>
                item.sessionId === sessionId
                  ? {
                      ...item,
                      batchId: result.batchId,
                      preparing: false,
                      total: result.total,
                      totalBytes: result.totalBytes,
                      prepared: result.total,
                      preparedBytes: result.totalBytes,
                    }
                  : item,
              ),
            )
          }
        }
        // 对方离线时后端直接排队（状态 pending），上线后自动上传
        if (result.total > 0 && result.queued) {
          showToast(t('status.peerOfflineQueued'))
        }
        return result.total > 0
      } catch (err) {
        // 准备阶段就失败时把对应会话收掉，别停在 0% 上
        setBatchSessions((prev) => prev.filter((item) => !item.preparing))
        showToast(String(err))
        return false
      }
    },
    [
      requestFileSendConfirm,
      showToast,
      trustLevelOf,
      upsertSnapshots,
      shadowName,
      appendShadowMessage,
      peersRef,
      byPeerRef,
      nextSessionId,
      dropBatchSession,
      batchSessionsRef,
      setBatchSessions,
      batchAbortRef,
      batchDismissedRef,
      dismissBatch,
      updateBatchSession,
    ],
  )

  /**
   * bulk 大批次直发：路径留在后端直接建批，前端只拿摘要与前 40 条预览。
   * 陌生设备确认弹窗只读取前 5 个文件名；准备阶段取消走 cancel_drop_batch。
   */
  const sendDropBatch = useCallback(
    async (peerId: string, token: string, count: number, existingSessionId?: string) => {
      if (isShadowPeer(peerId)) {
        void api.discardDropBatch(token).catch(() => {})
        return false
      }
      // 陌生设备先确认发送：确定前不创建/显示批量上传进度模态框
      const isUnknownPeer = trustLevelOf(peerId) === 0
      if (isUnknownPeer) {
        if (existingSessionId) dropBatchSession(existingSessionId)
        let peekPaths: string[] = []
        try {
          peekPaths = await api.peekDropBatch(token, 5)
        } catch {
          peekPaths = []
        }
        const peer = peersRef.current.find((item) => item.id === peerId)
        const history = byPeerRef.current[peerId] ?? []
        const peerName =
          peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
        const approved = await requestFileSendConfirm(peerId, peerName, peekPaths)
        if (!approved) {
          void api.discardDropBatch(token).catch(() => {})
          return false
        }
      }
      // 复用拖入瞬间预建的会话；没有则补建一个准备态会话
      let sessionId = isUnknownPeer ? undefined : existingSessionId
      if (!sessionId) {
        sessionId =
          (isUnknownPeer
            ? undefined
            : batchSessionsRef.current.find(
                (item) =>
                  item.peerId === peerId &&
                  item.preparing &&
                  !batchDismissedRef.current.has(item.sessionId) &&
                  !batchAbortRef.current.has(item.sessionId),
              )?.sessionId) ?? nextSessionId()
      }
      const sessionExists = batchSessionsRef.current.some((item) => item.sessionId === sessionId)
      if (!sessionExists) {
        const peer = peersRef.current.find((item) => item.id === peerId)
        const history = byPeerRef.current[peerId] ?? []
        batchAbortRef.current.delete(sessionId)
        batchDismissedRef.current.delete(sessionId)
        setBatchSessions((prev) =>
          prev.some((item) => item.sessionId === sessionId)
            ? prev
            : [
                ...prev,
                {
                  sessionId,
                  peerId,
                  peerName:
                    peer?.nickname ??
                    history[history.length - 1]?.peerName ??
                    t('status.unknownDevice'),
                  batchId: null,
                  preparing: true,
                  total: count,
                  totalBytes: 0,
                },
              ],
        )
      } else {
        updateBatchSession(sessionId, count, 0)
      }
      if (batchAbortRef.current.has(sessionId)) {
        dropBatchSession(sessionId)
        void api.cancelDropBatch(token).catch(() => {})
        return false
      }
      preparingDropTokensRef.current.set(sessionId, token)
      try {
        const result = await api.sendDropBatch(peerId, token)
        preparingDropTokensRef.current.delete(sessionId)
        if (result.invalidCount > 0) showToast(t('status.fileInvalid'))
        if (result.summary) {
          applyBatchSummary(result.summary)
        } else if (result.preview.length > 0) {
          upsertSnapshots(result.preview)
        }
        if (result.total === 0) {
          dropBatchSession(sessionId)
          return false
        }
        // 有效文件不足批量阈值时后端不建批：消息已按普通文件写入，收掉准备会话即可
        if (!result.batchId) {
          dropBatchSession(sessionId)
          return true
        }
        setBatchSessions((prev) =>
          prev.map((item) =>
            item.sessionId === sessionId
              ? {
                  ...item,
                  batchId: result.batchId,
                  preparing: false,
                  total: result.summary?.total ?? result.total,
                  totalBytes: result.summary?.totalBytes ?? result.totalBytes ?? item.totalBytes ?? 0,
                }
              : item,
          ),
        )
        if (result.queued) showToast(t('status.peerOfflineQueued'))
        return true
      } catch (err) {
        preparingDropTokensRef.current.delete(sessionId)
        dropBatchSession(sessionId)
        const message = String(err)
        // 用户准备阶段主动取消：不弹错误提示
        if (!message.includes('__drop_cancelled__')) showToast(message)
        return false
      }
    },
    [
      applyBatchSummary,
      byPeerRef,
      dropBatchSession,
      nextSessionId,
      peersRef,
      requestFileSendConfirm,
      showToast,
      trustLevelOf,
      updateBatchSession,
      upsertSnapshots,
      batchSessionsRef,
      setBatchSessions,
      batchAbortRef,
      batchDismissedRef,
      preparingDropTokensRef,
    ],
  )

  const sendText = useCallback(
    async (text: string, rich = false) => {
      const peerId = activeRef.current
      if (!peerId) return
      if (isShadowPeer(peerId)) {
        appendShadowMessage(
          shadowMessage(peerId, shadowName(peerId), { kind: 'text', text, rich }),
        )
        return
      }
      try {
        const message = await api.sendText(peerId, text, rich)
        upsertMessage(message)
        if (message.status === 'pending') showToast(t('status.peerOfflineQueued'))
        else if (message.kind === 'file') showToast(t('status.longTextSentAsFile'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage, appendShadowMessage, shadowName, activeRef],
  )

  const sendMessagesTo = useCallback(
    async (peerId: string, messages: ChatMessage[]) => {
      if (!messages.length) return
      if (isShadowPeer(peerId)) {
        const name = shadowName(peerId)
        for (const message of messages) {
          if (message.kind === 'text') {
            appendShadowMessage(
              shadowMessage(peerId, name, {
                kind: 'text',
                text: message.text ?? '',
                rich: message.rich,
              }),
            )
          }
        }
        const paths = messages
          .filter((message) => message.kind !== 'text' && message.filePath)
          .map((message) => message.filePath as string)
        if (paths.length) await sendFilesTo(peerId, paths)
        return
      }
      try {
        let didSend = false
        // 按原始顺序发送：文本逐条落库，连续文件聚成一批（保留宫格与批次语义）。
        // 每段都 await 完成后再处理下一段，保证后段 seq 一定大于前段，顺序与选中顺序一致。
        let pendingPaths: string[] = []
        const flushFiles = async () => {
          if (pendingPaths.length && (await sendFilesTo(peerId, pendingPaths))) didSend = true
          pendingPaths = []
        }
        for (const message of messages) {
          if (message.kind === 'text') {
            await flushFiles()
            const sent = await api.sendText(peerId, message.text ?? '', Boolean(message.rich))
            upsertMessage(sent)
            didSend = true
          } else if (message.filePath) {
            pendingPaths.push(message.filePath)
          }
        }
        await flushFiles()
        if (didSend) showToast(t('status.sent'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [sendFilesTo, showToast, upsertMessage, appendShadowMessage, shadowName],
  )

  const retrySend = useCallback(
    async (id: string) => {
      try {
        upsertMessage(await api.retrySend(id))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage],
  )

  const retryReceive = useCallback(
    async (id: string) => {
      try {
        upsertMessage(await api.retryReceive(id))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage],
  )

  return {
    sendFilesTo,
    sendDropBatch,
    sendText,
    sendMessagesTo,
    retrySend,
    retryReceive,
  }
}
