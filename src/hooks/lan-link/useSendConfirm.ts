import { useCallback, useRef, useState, type MutableRefObject } from 'react'

import { api } from '../../lib/api'
import type { FileSendConfirm, TrustedPeer } from '../../types'

interface SendConfirmDeps {
  showToast: (text: string) => void
  setTrustedPeers: (peers: TrustedPeer[]) => void
  trustedRef: MutableRefObject<TrustedPeer[]>
}

/** 陌生设备发文件确认弹窗：发起请求并按用户决定写入普通信任 */
export function useSendConfirm({
  showToast,
  setTrustedPeers,
  trustedRef,
}: SendConfirmDeps) {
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

  return {
    fileSendConfirm,
    requestFileSendConfirm,
    resolveFileSendConfirm,
  }
}
