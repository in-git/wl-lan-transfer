import { useCallback, useRef, useState, type MutableRefObject } from 'react'
import { open } from '@tauri-apps/plugin-dialog'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import { isShadowPeer, shadowMessage } from '../../lib/shadowPeers'
import type {
  ChatMessage,
  FileSendConfirm,
  Peer,
  TrustedPeer,
} from '../../types'

interface SendingDeps {
  showToast: (text: string) => void
  peersRef: MutableRefObject<Peer[]>
  activeRef: MutableRefObject<string | null>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  upsertMessage: (message: ChatMessage) => void
  upsertSnapshot: (message: ChatMessage) => void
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
  appendShadowMessage,
  shadowName,
  trustLevelOf,
  setTrustedPeers,
  trustedRef,
}: SendingDeps) {
  const [fileSendConfirm, setFileSendConfirm] = useState<FileSendConfirm | null>(null)
  /** 陌生设备发文件确认弹窗的回调 */
  const fileConfirmResolveRef = useRef<((approved: boolean) => void) | null>(null)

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
    async (peerId: string, paths: string[]) => {
      if (paths.length === 0) return false
      if (isShadowPeer(peerId)) {
        const name = shadowName(peerId)
        const checks = await Promise.all(
          paths.map(async (path) => {
            const exists = await api.fileExists(path).catch(() => false)
            const size = exists ? await api.fileSize(path).catch(() => null) : null
            return { path, exists, size }
          }),
        )
        const valid = checks.filter((item) => item.exists)
        if (valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) return false
        for (const item of valid) {
          appendShadowMessage(
            shadowMessage(peerId, name, {
              kind: 'file',
              fileName: item.path.split(/[\\/]/).pop() ?? item.path,
              fileSize: item.size ?? 0,
              filePath: item.path,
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
        const checks = await Promise.all(
          paths.map(async (path) => [path, await api.fileExists(path).catch(() => false)] as const),
        )
        const valid = checks.filter(([, exists]) => exists).map(([path]) => path)
        if (valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) return false
        const messages = await api.sendFiles(peerId, valid)
        // 返回的是创建时快照（状态固定为 sending）；小文件可能在 invoke 返回前就已传完，
        // 用快照合并时不能把本地 done/failed 覆盖回 sending。
        messages.forEach(upsertSnapshot)
        // 对方离线时后端直接排队（状态 pending），上线后自动上传
        if (messages.length > 0 && messages.every((message) => message.status === 'pending')) {
          showToast(t('status.peerOfflineQueued'))
        }
        return messages.length > 0
      } catch (err) {
        showToast(String(err))
        return false
      }
    },
    [
      requestFileSendConfirm,
      showToast,
      trustLevelOf,
      upsertSnapshot,
      shadowName,
      appendShadowMessage,
      peersRef,
      byPeerRef,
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
    sendFilesTo,
    sendText,
    sendMessagesTo,
    retrySend,
    retryReceive,
    pickFiles,
  }
}
