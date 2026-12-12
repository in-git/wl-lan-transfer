import { useCallback, useRef, useState, type MutableRefObject } from 'react'
import { open } from '@tauri-apps/plugin-dialog'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import {
  startSuperBatchUpload,
  type SuperBatchUploadHandle,
} from '../../lib/superBatchClient'
import { isShadowPeer, shadowMessage } from '../../lib/shadowPeers'
import type {
  BatchSendState,
  ChatMessage,
  FileMeta,
  FileSendConfirm,
  SuperBatchSendState,
  Peer,
  TrustedPeer,
} from '../../types'
import { BATCH_SEND_DIALOG_THRESHOLD, SUPER_BATCH_FILE_THRESHOLD } from './constants'

/** 发送入口的附加信息：viaDrop 只标记来源，批量弹窗改为按文件数判定 */
interface SendFilesOptions {
  viaDrop?: boolean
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
  /** 大批量拖入发送的全屏进度弹窗（普通批量上传模式，≤1000 个文件） */
  const [batchSend, setBatchSend] = useState<BatchSendState | null>(null)
  /** 超级批量上传（>1000 个文件）的全屏进度弹窗，独立于普通批量模式 */
  const [superBatchSend, setSuperBatchSend] = useState<SuperBatchSendState | null>(null)
  /** 陌生设备发文件确认弹窗的回调 */
  const fileConfirmResolveRef = useRef<((approved: boolean) => void) | null>(null)
  /** 准备阶段用户点了取消：后端创建完消息后立即撤销，避免取消无效 */
  const batchAbortRef = useRef(false)
  /** 超级批量传输 Worker 句柄：取消时叫停调度 */
  const superBatchHandleRef = useRef<SuperBatchUploadHandle | null>(null)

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

  /** 超级批量上传：调度在 Worker，全部文件一次性走普通上传链路（send_files），
   * 等全部终态后结束。主线程只做 invoke 代理与状态轮询。
   * 整次超级批量使用同一个 superBatchId，聊天流据此聚合成一张超级批量卡片 */
  const runSuperBatchSend = useCallback(
    async (peerId: string, metas: FileMeta[], totalBytes: number) => {
      const peer = peersRef.current.find((item) => item.id === peerId)
      const history = byPeerRef.current[peerId] ?? []
      const paths = metas.map((item) => item.path)
      const superBatchId = `sb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      setSuperBatchSend({
        superBatchId,
        peerId,
        peerName:
          peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice'),
        total: paths.length,
        totalBytes,
        files: [],
      })
      let offlineToastShown = false
      const handle = startSuperBatchUpload(
        peerId,
        superBatchId,
        metas.map((item) => ({ path: item.path, size: item.size })),
        {
          onBatch: (messages) => {
            upsertSnapshots(messages)
            if (!offlineToastShown && messages.every((message) => message.status === 'pending')) {
              offlineToastShown = true
              showToast(t('status.peerOfflineQueued'))
            }
            setSuperBatchSend((prev) =>
              prev
                ? {
                    ...prev,
                    files: [
                      ...prev.files,
                      ...messages.map((message) => ({
                        id: message.id,
                        size: message.fileSize ?? 0,
                      })),
                    ],
                  }
                : prev,
            )
          },
          onError: (message) => showToast(message),
          getPeerMessages: () => byPeerRef.current[peerId] ?? [],
        },
      )
      superBatchHandleRef.current = handle
      const result = await handle.result
      superBatchHandleRef.current = null
      // 取消时弹窗已由 cancelSuperBatchSend 收掉；正常跑完交给弹窗展示完成态并自动关闭
      if (result.aborted) {
        setSuperBatchSend(null)
        return false
      }
      return true
    },
    [byPeerRef, peersRef, showToast, upsertSnapshots],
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
        // 超级批量上传（超过 SUPER_BATCH_FILE_THRESHOLD，即 >1000 个文件）：走独立的
        // Worker 分批调度链路，与普通批量上传彻底分开；不弹普通批量进度弹窗
        if (valid.length > SUPER_BATCH_FILE_THRESHOLD) {
          return await runSuperBatchSend(
            peerId,
            validMetas,
            validMetas.reduce((sum, item) => sum + item.size, 0),
          )
        }
        // 普通批量上传：先弹全屏进度弹窗，再做发送逻辑，避免发送瞬间聊天页先冒出一堆文件
        const batch = valid.length > BATCH_SEND_DIALOG_THRESHOLD
        if (batch) {
          const peer = peersRef.current.find((item) => item.id === peerId)
          const history = byPeerRef.current[peerId] ?? []
          batchAbortRef.current = false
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
        const messages = await api.sendFiles(peerId, valid)
        // 准备阶段点了取消：消息已创建，直接撤销本批次，不再进入传输
        if (batch && batchAbortRef.current) {
          batchAbortRef.current = false
          setBatchSend(null)
          await Promise.all(
            messages.map((message) => api.cancelReceive(message.id, peerId).catch(() => {})),
          )
          return false
        }
        // 返回的是创建时快照（状态固定为 sending）；小文件可能在 invoke 返回前就已传完，
        // 用快照合并时不能把本地 done/failed 覆盖回 sending。
        upsertSnapshots(messages)
        if (batch) {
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
      runSuperBatchSend,
    ],
  )

  /** 关闭全屏发送进度弹窗（全部结束后由弹窗调用） */
  const closeBatchSend = useCallback(() => setBatchSend(null), [])

  /** 取消本批次仍在传输或排队的文件，已完成 / 已失败的文件保持原样 */
  const cancelBatchSend = useCallback(async () => {
    const current = batchSend
    if (!current) return
    // 准备阶段还没有消息 id，先立标记，等 sendFiles 返回后由发送流程自行撤销
    batchAbortRef.current = true
    setBatchSend(null)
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
    await Promise.all(
      cancellable.map((id) => api.cancelReceive(id, current.peerId).catch(() => {})),
    )
  }, [batchSend, byPeerRef])

  /** 取消超级批量上传：叫停 Worker 调度，并撤销仍在传输或排队的已创建消息 */
  const cancelSuperBatchSend = useCallback(async () => {
    superBatchHandleRef.current?.abort()
    superBatchHandleRef.current = null
    const current = superBatchSend
    setSuperBatchSend(null)
    if (!current) return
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
    await Promise.all(
      cancellable.map((id) => api.cancelReceive(id, current.peerId).catch(() => {})),
    )
  }, [superBatchSend, byPeerRef])

  /** 关闭超级批量上传弹窗（全部结束后由弹窗自动调用，也可手动关闭） */
  const closeSuperBatchSend = useCallback(() => setSuperBatchSend(null), [])

  /** 一键重传超级批量上传中所有失败的文件（复用原消息卡片断点续传） */
  const retrySuperBatchFailed = useCallback(async () => {
    const current = superBatchSend
    if (!current) return
    const statusById = new Map(
      (byPeerRef.current[current.peerId] ?? []).map((message) => [message.id, message.status]),
    )
    const failedIds = current.files
      .map((file) => file.id)
      .filter((id) => statusById.get(id) === 'failed')
    if (failedIds.length === 0) return
    let retried = 0
    for (const id of failedIds) {
      try {
        upsertMessage(await api.retrySend(id))
        retried += 1
      } catch {
        // 单个失败不影响其余重传
      }
    }
    showToast(retried > 0 ? `已重传 ${retried} 个失败文件` : '重传失败，请稍后再试')
  }, [superBatchSend, byPeerRef, upsertMessage, showToast])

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
    superBatchSend,
    cancelSuperBatchSend,
    closeSuperBatchSend,
    retrySuperBatchFailed,
    sendFilesTo,
    sendText,
    sendMessagesTo,
    retrySend,
    retryReceive,
    pickFiles,
  }
}
