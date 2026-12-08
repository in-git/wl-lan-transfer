import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'

import { t } from '../../i18n'
import { api } from '../../lib/api'
import type {
  ChatMessage,
  Peer,
  TrustIncomingRequest,
  TrustPairingState,
  TrustResultEvent,
  TrustRevokedEvent,
  TrustedPeer,
} from '../../types'

interface TrustDeps {
  showToast: (text: string) => void
  peersRef: MutableRefObject<Peer[]>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  /** 信任撤销时清理对应远程访问会话 */
  revokePeerAccess: (peerId: string) => void
}

/** 设备信任：绝对信任配对、信任等级与撤销处理 */
export function useTrust({ showToast, peersRef, byPeerRef, revokePeerAccess }: TrustDeps) {
  const [trustedPeers, setTrustedPeers] = useState<TrustedPeer[]>([])
  const [trustPairing, setTrustPairing] = useState<TrustPairingState | null>(null)
  const [trustIncoming, setTrustIncoming] = useState<TrustIncomingRequest | null>(null)

  const trustedRef = useRef<TrustedPeer[]>([])
  /** 绝对信任配对超时定时器 */
  const trustTimeoutRef = useRef(0)

  useEffect(() => {
    trustedRef.current = trustedPeers
  }, [trustedPeers])

  const trustLevelOf = useCallback(
    (peerId: string) => trustedRef.current.find((peer) => peer.id === peerId)?.level ?? 0,
    [],
  )

  const stopTrustTimeout = useCallback(() => {
    if (trustTimeoutRef.current) {
      window.clearTimeout(trustTimeoutRef.current)
      trustTimeoutRef.current = 0
    }
  }, [])

  useEffect(() => () => stopTrustTimeout(), [stopTrustTimeout])

  const startAbsoluteTrust = useCallback(
    async (peerId: string, nickname: string) => {
      try {
        const info = await api.startTrustPairing(peerId)
        stopTrustTimeout()
        setTrustPairing({
          requestId: info.requestId,
          code: info.code,
          peerId: info.peerId,
          peerName: info.peerName || nickname,
          status: 'waiting',
        })
        trustTimeoutRef.current = window.setTimeout(() => {
          trustTimeoutRef.current = 0
          setTrustPairing((prev) =>
            prev && prev.requestId === info.requestId && prev.status === 'waiting'
              ? { ...prev, status: 'failed', message: t('status.trustWaitTimeout') }
              : prev,
          )
          void api.cancelTrustPairing(info.requestId).catch(() => {})
        }, 120_000)
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, stopTrustTimeout],
  )

  const cancelAbsoluteTrust = useCallback(async () => {
    const current = trustPairing
    stopTrustTimeout()
    setTrustPairing(null)
    if (current?.status === 'waiting') {
      await api.cancelTrustPairing(current.requestId).catch(() => {})
    }
  }, [trustPairing, stopTrustTimeout])

  const closeAbsoluteTrust = useCallback(() => {
    stopTrustTimeout()
    setTrustPairing(null)
  }, [stopTrustTimeout])

  const handleTrustRequest = useCallback(
    (request: TrustIncomingRequest) => {
      setTrustIncoming(request)
      showToast(
        t('status.trustRequestToast', { name: request.fromName || t('status.aDevice') }),
      )
    },
    [showToast],
  )

  const handleTrustResult = useCallback(
    (result: TrustResultEvent) => {
      stopTrustTimeout()
      setTrustPairing((prev) =>
        prev && prev.requestId === result.requestId
          ? {
              ...prev,
              status: result.approved ? 'success' : 'failed',
              message: result.approved ? undefined : t('status.trustRejectedByPeer'),
            }
          : prev,
      )
      if (result.approved) {
        void api
          .getTrustedPeers()
          .then((list) => {
            trustedRef.current = list
            setTrustedPeers(list)
          })
          .catch(() => {})
      }
    },
    [stopTrustTimeout],
  )

  const handleTrustCancel = useCallback((requestId: string) => {
    setTrustIncoming((prev) => (prev?.requestId === requestId ? null : prev))
  }, [])

  const handleTrustRevoked = useCallback(
    (event: TrustRevokedEvent) => {
      setTrustedPeers((prev) => {
        const next = prev.filter((peer) => peer.id !== event.peerId)
        trustedRef.current = next
        return next
      })
      revokePeerAccess(event.peerId)
      showToast(
        t('status.trustRevokedToast', { name: event.peerName || t('app.peerDevice') }),
      )
    },
    [revokePeerAccess, showToast],
  )

  const respondTrustRequest = useCallback(
    async (requestId: string, code: string, accept: boolean) => {
      try {
        const list = await api.respondTrustRequest(requestId, code, accept)
        trustedRef.current = list
        setTrustedPeers(list)
        setTrustIncoming(null)
        showToast(accept ? t('status.trustEstablished') : t('status.pairingRejected'))
        return null
      } catch (err) {
        const message = String(err)
        showToast(message)
        return message
      }
    },
    [showToast],
  )

  const setTrustLevel = useCallback(
    async (peerId: string, nickname: string, level: number) => {
      try {
        // 别名仅用于本机显示，写入信任记录时始终使用设备真实昵称
        const history = byPeerRef.current[peerId] ?? []
        const realName =
          peersRef.current.find((peer) => peer.id === peerId)?.nickname ||
          trustedRef.current.find((peer) => peer.id === peerId)?.nickname ||
          history[history.length - 1]?.peerName ||
          nickname
        const list = await api.setTrustLevel(peerId, realName, level)
        trustedRef.current = list
        setTrustedPeers(list)
        showToast(level === 0 ? t('status.trustOff') : t('status.trustNormal'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [byPeerRef, peersRef, showToast],
  )

  return {
    trustedPeers,
    trustedRef,
    setTrustedPeers,
    trustLevelOf,
    trustPairing,
    trustIncoming,
    startAbsoluteTrust,
    cancelAbsoluteTrust,
    closeAbsoluteTrust,
    handleTrustRequest,
    handleTrustResult,
    handleTrustCancel,
    handleTrustRevoked,
    respondTrustRequest,
    setTrustLevel,
  }
}
