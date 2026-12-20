import type { MutableRefObject } from 'react'

import type {
  BatchSummary,
  ChatMessage,
  Peer,
  TrustedPeer,
} from '../../types'
import { useBatchSessions } from './useBatchSessions'
import { useFileTransfers } from './useFileTransfers'
import { useSendConfirm } from './useSendConfirm'

interface SendingDeps {
  showToast: (text: string) => void
  peersRef: MutableRefObject<Peer[]>
  activeRef: MutableRefObject<string | null>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  upsertMessage: (message: ChatMessage) => void
  upsertSnapshot: (message: ChatMessage) => void
  upsertSnapshots: (messages: ChatMessage[]) => void
  /** bulk 批次摘要写入（applyBatchSummary） */
  applyBatchSummary: (summary: BatchSummary) => void
  appendShadowMessage: (message: ChatMessage) => void
  shadowName: (peerId: string) => string
  /** 立即从界面移除整批卡片，返回撤销函数：先处理 UI，再等待后端结果 */
  dismissBatch: (batchId: string, peerId: string) => () => void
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
  upsertSnapshots,
  applyBatchSummary,
  appendShadowMessage,
  shadowName,
  dismissBatch,
  trustLevelOf,
  setTrustedPeers,
  trustedRef,
}: SendingDeps) {
  const confirm = useSendConfirm({
    showToast,
    setTrustedPeers,
    trustedRef,
  })
  const batch = useBatchSessions({
    peersRef,
    byPeerRef,
    trustLevelOf,
    dismissBatch,
  })
  const transfers = useFileTransfers({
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
    requestFileSendConfirm: confirm.requestFileSendConfirm,
    batchSessionsRef: batch.batchSessionsRef,
    setBatchSessions: batch.setBatchSessions,
    batchAbortRef: batch.batchAbortRef,
    batchDismissedRef: batch.batchDismissedRef,
    preparingDropTokensRef: batch.preparingDropTokensRef,
    nextSessionId: batch.nextSessionId,
    dropBatchSession: batch.dropBatchSession,
    updateBatchSession: batch.updateBatchSession,
  })

  return {
    fileSendConfirm: confirm.fileSendConfirm,
    resolveFileSendConfirm: confirm.resolveFileSendConfirm,
    batchSessions: batch.batchSessions,
    uploadQueue: batch.uploadQueue,
    beginBatchSession: batch.beginBatchSession,
    updateBatchSession: batch.updateBatchSession,
    handleDropProgress: batch.handleDropProgress,
    handleUploadPrepare: batch.handleUploadPrepare,
    dropBatchSession: batch.dropBatchSession,
    cancelBatchSend: batch.cancelBatchSend,
    closeBatchSend: batch.closeBatchSend,
    openBatchProgress: batch.openBatchProgress,
    sendFilesTo: transfers.sendFilesTo,
    sendDropBatch: transfers.sendDropBatch,
    sendText: transfers.sendText,
    sendMessagesTo: transfers.sendMessagesTo,
    retrySend: transfers.retrySend,
    retryReceive: transfers.retryReceive,
  }
}
