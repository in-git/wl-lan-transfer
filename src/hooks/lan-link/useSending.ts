import { useCallback, useRef, useState, type MutableRefObject } from 'react'
import { open } from '@tauri-apps/plugin-dialog'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { isShadowPeer, shadowMessage } from '../../lib/shadowPeers'
import type {
  BatchSendState,
  ChatMessage,
  FileSendConfirm,
  Peer,
  TrustedPeer,
} from '../../types'
import { BATCH_SEND_DIALOG_THRESHOLD } from './constants'

/** 发送入口的附加信息：viaDrop 只标记来源；relPaths 与 paths 对应，接收端据此镜像目录结构 */
interface SendFilesOptions {
  viaDrop?: boolean
  relPaths?: (string | null)[]
}

interface SendingDeps {
  showToast: (text: string) => void
  peersRef: MutableRefObject<Peer[]>
  activeRef: MutableRefObject<string | null>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  upsertMessage: (message: ChatMessage) => void
  upsertSnapshot: (message: ChatMessage) => void
  upsertSnapshots: (messages: ChatMessage[]) => void
  appendShadowMessage: (message: ChatMessage) => void
  shadowName: (peerId: string) => string
  trustLevelOf: (peerId: string) => number
  setTrustedPeers: (peers: TrustedPeer[]) => void
  trustedRef: MutableRefObject<TrustedPeer[]>
}

/** 文本/文件发送、陌生设备确认弹窗与本地选文件 */
export function useSending({
  showToast,
  peersRef,
  activeRef,
  byPeerRef,
  upsertMessage,
  upsertSnapshot,
  upsertSnapshots,
  appendShadowMessage,
  shadowName,
  trustLevelOf,
  setTrustedPeers,
  trustedRef,
}: SendingDeps) {
  const [fileSendConfirm, setFileSendConfirm] = useState<FileSendConfirm | null>(null)
  /** 大批量拖入发送的全屏进度弹窗（普通批量上传模式） */
  const [batchSend, setBatchSend] = useState<BatchSendState | null>(null)
  /** 陌生设备发文件确认弹窗的回调 */
  const fileConfirmResolveRef = useRef<((approved: boolean) => void) | null>(null)
  /** 准备阶段用户点了取消：后端创建完消息后立即撤销，避免取消无效 */
  const batchAbortRef = useRef(false)
  /** 用户手动关闭了批量进度弹窗：传输照常进行，弹窗不再自动弹回 */
  const batchDismissedRef = useRef(false)

  const requestFileSendConfirm = useCallback(
    (peerId: string, peerName: string, paths: string[]) =>
      new Promise<boolean>((resolve) => {
        fileConfirmResolveRef.current?.(false)
        fileConfirmResolveRef.current = resolve
        setFileSendConfirm({ peerId, peerName, paths })
      }),
    [],
  )

  const resolveFileSendConfirm = useCallback(
    async (approved: boolean, trust: boolean) => {
      const pending = fileSendConfirm
      const resolve = fileConfirmResolveRef.current
      fileConfirmResolveRef.current = null
      setFileSendConfirm(null)
      if (approved && trust && pending) {
        try {
          const list = await api.setTrustLevel(pending.peerId, pending.peerName, 1)
          trustedRef.current = list
          setTrustedPeers(list)
        } catch (err) {
          showToast(String(err))
        }
      }
      resolve?.(approved)
    },
    [fileSendConfirm, showToast, setTrustedPeers, trustedRef],
  )

  const sendFilesTo = useCallback(
    async (peerId: string, paths: string[], options?: SendFilesOptions) => {
      if (paths.length === 0) return false
      if (isShadowPeer(peerId)) {
        const name = shadowName(peerId)
        const metas = await api.inspectFiles(paths)
        const valid = metas.filter((item) => item.exists)
        if (valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) return false
        const batchId = `shadow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        for (const item of valid) {
          appendShadowMessage(
            shadowMessage(peerId, name, {
              kind: 'file',
              fileName: item.name,
              fileSize: item.size,
              filePath: item.path,
              batchId,
            }),
          )
        }
        return true
      }
      if (trustLevelOf(peerId) === 0) {
        const peer = peersRef.current.find((item) => item.id === peerId)
        const history = byPeerRef.current[peerId] ?? []
        const peerName =
          peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
        const approved = await requestFileSendConfirm(peerId, peerName, paths)
        if (!approved) return false
      }
      try {
        const metas = await api.inspectFiles(paths)
        const validMetas = metas.filter((item) => item.exists)
        const valid = validMetas.map((item) => item.path)
        if (valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) return false
        // 有效路径对应的相对路径（拖入文件夹时保留目录结构）
        const relByPath = new Map(
          paths.map((path, index) => [path, options?.relPaths?.[index] ?? null]),
        )
        const relPaths = valid.map((path) => relByPath.get(path) ?? null)
        // 普通批量上传：先弹全屏进度弹窗，再做发送逻辑，避免发送瞬间聊天页先冒出一堆文件
        const batch = valid.length > BATCH_SEND_DIALOG_THRESHOLD
        if (batch) {
          const peer = peersRef.current.find((item) => item.id === peerId)
          const history = byPeerRef.current[peerId] ?? []
          batchAbortRef.current = false
          batchDismissedRef.current = false
          setBatchSend({
            peerId,
            peerName:
              peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice'),
            batchId: null,
            files: [],
            preparing: true,
            total: valid.length,
            totalBytes: validMetas.reduce((sum, item) => sum + item.size, 0),
          })
        }
        const messages = await api.sendFiles(peerId, valid, relPaths)
        // 准备阶段点了取消：消息已创建，直接撤销本批次，不再进入传输
        if (batch && batchAbortRef.current) {
          batchAbortRef.current = false
          setBatchSend(null)
          // 有批次号时走整批取消：接收端同步移除该批次的接收卡片；
          // 单个批量 invoke 替代逐条 cancel_receive（上万文件时是上万次 IPC）
          const batchId = messages[0]?.batchId
          if (batchId) {
            await api.cancelSendBatch(batchId, peerId).catch(() => {})
          } else {
            await api
              .cancelSends(
                messages.map((message) => message.id),
                peerId,
              )
              .catch(() => {})
          }
          return false
        }
        // 返回的是创建时快照（状态固定为 sending）；小文件可能在 invoke 返回前就已传完，
        // 用快照合并时不能把本地 done/failed 覆盖回 sending。
        upsertSnapshots(messages)
        // 用户已在准备阶段手动关闭弹窗：只不再弹出，传输继续
        if (batch && !batchDismissedRef.current) {
          // 拿到真实消息 id 后把弹窗从准备态切到进度态
          if (messages.length === 0) {
            setBatchSend(null)
          } else {
            setBatchSend({
              peerId,
              peerName: messages[0].peerName,
              batchId: messages[0].batchId ?? null,
              files: messages.map((message) => ({
                id: message.id,
                size: message.fileSize ?? 0,
              })),
            })
          }
        }
        // 对方离线时后端直接排队（状态 pending），上线后自动上传
        if (messages.length > 0 && messages.every((message) => message.status === 'pending')) {
          showToast(t('status.peerOfflineQueued'))
        }
        return messages.length > 0
      } catch (err) {
        // 准备阶段就失败时把弹窗收掉，别停在 0% 上
        setBatchSend((prev) => (prev?.preparing ? null : prev))
        showToast(String(err))
        return false
      }
    },
    [
      requestFileSendConfirm,
      showToast,
      trustLevelOf,
      upsertSnapshot,
      upsertSnapshots,
      shadowName,
      appendShadowMessage,
      peersRef,
      byPeerRef,
    ],
  )

  /** 关闭全屏发送进度弹窗：只收起界面，已在传输的批量文件继续传输 */
  const closeBatchSend = useCallback(() => {
    batchDismissedRef.current = true
    setBatchSend(null)
  }, [])

  /** 发送方点击聊天里的批次卡片：按批次号重新打开发送进度弹窗 */
  const openBatchProgress = useCallback(
    (peerId: string, batchId: string, total: number) => {
      const history = byPeerRef.current[peerId] ?? []
      const files = history
        .filter((message) => message.batchId === batchId)
        .map((message) => ({ id: message.id, size: message.fileSize ?? 0 }))
      if (files.length === 0) return
      const peer = peersRef.current.find((item) => item.id === peerId)
      batchDismissedRef.current = false
      setBatchSend({
        peerId,
        peerName:
          peer?.nickname ??
          history[history.length - 1]?.peerName ??
          t('status.unknownDevice'),
        batchId,
        files,
        total: Math.max(total, files.length),
      })
    },
    [byPeerRef, peersRef],
  )

  /** 取消本批次仍在传输或排队的文件，已完成 / 已失败的文件保持原样 */
  const cancelBatchSend = useCallback(async () => {
    const current = batchSend
    if (!current) return
    // 准备阶段还没有消息 id，先立标记，等 sendFiles 返回后由发送流程自行撤销
    batchAbortRef.current = Boolean(current.preparing)
    setBatchSend(null)
    // 已有批次号：整批取消，接收端同步移除该批次的接收卡片；
    // 逐条 upload/cancel 只会让接收端把卡片停在接收中
    if (current.batchId) {
      await api.cancelSendBatch(current.batchId, current.peerId).catch(() => {})
      return
    }
    const statusById = new Map(
      (byPeerRef.current[current.peerId] ?? []).map((message) => [message.id, message.status]),
    )
    const cancellable = current.files
      .map((file) => file.id)
      .filter((id) => {
        const status = statusById.get(id)
        return (
          status === 'pending' ||
          status === 'sending' ||
          status === 'receiving' ||
          status === 'paused'
        )
      })
    // 单个批量取消 invoke：后端一次标记 + 一次扫描更新状态，避免上万次 IPC × 全表扫描
    if (cancellable.length > 0) {
      await api.cancelSends(cancellable, current.peerId).catch(() => {})
    }
  }, [batchSend, byPeerRef])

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
        const texts = messages.filter((message) => message.kind === 'text')
        for (const message of texts) {
          const sent = await api.sendText(peerId, message.text ?? '', Boolean(message.rich))
          upsertMessage(sent)
          didSend = true
        }
        const paths = messages
          .filter((message) => message.kind !== 'text' && message.filePath)
          .map((message) => message.filePath as string)
        if (paths.length && (await sendFilesTo(peerId, paths))) didSend = true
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

  const pickFiles = useCallback(async () => {
    const peerId = activeRef.current
    if (!peerId) return
    try {
      const selected = await open({
        multiple: true,
        title: t('status.pickFilesTitle'),
      })
      if (!selected) return
      const paths = Array.isArray(selected) ? selected : [selected]
      if (paths.length > 0) await sendFilesTo(peerId, paths)
    } catch (err) {
      showToast(String(err))
    }
  }, [activeRef, sendFilesTo, showToast])

  return {
    fileSendConfirm,
    resolveFileSendConfirm,
    batchSend,
    cancelBatchSend,
    closeBatchSend,
    openBatchProgress,
    sendFilesTo,
    sendText,
    sendMessagesTo,
    retrySend,
    retryReceive,
    pickFiles,
  }
}
