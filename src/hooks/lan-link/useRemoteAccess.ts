import type { MutableRefObject } from 'react'

import type { Peer } from '../../types'
import { useRemoteAccessSession } from './useRemoteAccessSession'
import { useRemoteDownloads } from './useRemoteDownloads'
import { useRemoteFileActions } from './useRemoteFileActions'

interface RemoteAccessDeps {
  showToast: (text: string) => void
  pushSystemNotice: (peerId: string, text: string) => void
  /** 供稳定回调读取最新在线设备，避免频繁重建事件订阅 */
  peersRef: MutableRefObject<Peer[]>
}

/** 远程访问（双向共享）会话、下载任务与共享监控状态 */
export function useRemoteAccess({ showToast, pushSystemNotice, peersRef }: RemoteAccessDeps) {
  const session = useRemoteAccessSession({ showToast, pushSystemNotice, peersRef })
  const downloads = useRemoteDownloads({ showToast })
  const fileActions = useRemoteFileActions({ showToast })

  return {
    accessIncoming: session.accessIncoming,
    remoteAccess: session.remoteAccess,
    remoteClosed: session.remoteClosed,
    sharedAccess: session.sharedAccess,
    remoteDownloads: downloads.remoteDownloads,
    sharedDownloads: downloads.sharedDownloads,
    sharedActivity: downloads.sharedActivity,
    revokePeerAccess: session.revokePeerAccess,
    alertIncomingAccess: session.alertIncomingAccess,
    clearAccessAlert: session.clearAccessAlert,
    handleAccessRequest: session.handleAccessRequest,
    handleAccessRequestCancelled: session.handleAccessRequestCancelled,
    handleAccessState: session.handleAccessState,
    handleAccessShared: session.handleAccessShared,
    handleRemoteDownload: downloads.handleRemoteDownload,
    handleSharedDownload: downloads.handleSharedDownload,
    handleSharedActivity: downloads.handleSharedActivity,
    armAccessTimeout: session.armAccessTimeout,
    startRemoteAccess: session.startRemoteAccess,
    requestRemoteReselect: session.requestRemoteReselect,
    stopRemoteAccess: session.stopRemoteAccess,
    checkRemoteAccess: session.checkRemoteAccess,
    reconcileAccessState: session.reconcileAccessState,
    clearRemoteClosed: session.clearRemoteClosed,
    respondAccessRequest: session.respondAccessRequest,
    listRemoteAccess: fileActions.listRemoteAccess,
    openRemoteFile: fileActions.openRemoteFile,
    remoteAccessPreviewUrl: fileActions.remoteAccessPreviewUrl,
    downloadRemoteFile: fileActions.downloadRemoteFile,
    downloadRemoteSelection: fileActions.downloadRemoteSelection,
    prepareRemoteDrag: fileActions.prepareRemoteDrag,
    startRemoteDownload: fileActions.startRemoteDownload,
    startRemoteSelectionDownload: fileActions.startRemoteSelectionDownload,
    pauseRemoteDownload: downloads.pauseRemoteDownload,
    resumeRemoteDownload: downloads.resumeRemoteDownload,
    cancelRemoteDownload: downloads.cancelRemoteDownload,
    dismissRemoteDownload: downloads.dismissRemoteDownload,
    pauseSharedDownload: downloads.pauseSharedDownload,
    resumeSharedDownload: downloads.resumeSharedDownload,
    cancelSharedDownload: downloads.cancelSharedDownload,
    dismissSharedDownload: downloads.dismissSharedDownload,
    disconnectSharedAccess: session.disconnectSharedAccess,
  }
}
