import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { listenShared as listen } from './lib/tauriEvents'
import { ShieldAlert } from 'lucide-react'
import ChatView from './views/chat'
import EmptyStateView from './views/empty-state'
import FavoriteFilesView from './views/favorite-files'
import NicknameView from './views/nickname'
import SettingsView from './views/settings'
import RemoteFilesView from './views/remote-files'
import SharedAccessView from './views/shared-access'
import SidebarView from './views/sidebar'
import TitleBar from './views/title-bar'
import TrashView from './views/trash'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './components/ui/alert-dialog'
import { TooltipProvider } from './components/ui/tooltip'
import BatchSendDialog from './components/BatchSendDialog'
import { AbsoluteTrustDialog, TrustRequestDialog } from './components/TrustDialogs'
import { RemoteAccessRequestDialog } from './components/RemoteAccessRequestDialog'
import { SharedAccessBanner } from './components/SharedAccessBanner'
import { DevicePickerProvider, useDevicePicker } from './components/DevicePicker'
import { deviceCode } from './lib/device'
import { isRichTextFileName } from './lib/richHtml'
import { api } from './lib/api'
import { useT } from './i18n'
import { useLanLink } from './hooks/useLanLink'
import { TransferActionLockProvider } from './hooks/useTransferActionLock'
import { useWindowSize } from './hooks/useWindowSize'
import type { ChatMessage, FileExistsConfirm, FileSendConfirm, ShareRequest } from './types'

/** 向陌生设备发送文件前的确认弹窗 */
function SendConfirmDialog({
  request,
  onResolve,
}: {
  request: FileSendConfirm | null
  onResolve: (approved: boolean, trust: boolean) => void
}) {
  const t = useT()
  const [trust, setTrust] = useState(false)

  useEffect(() => {
    if (request) setTrust(false)
  }, [request])

  if (!request) return null
  const names = request.paths.map((path) => path.split(/[\\/]/).pop() || path)
  const shown = names.slice(0, 5)

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onResolve(false, false)
      }}
    >
      <AlertDialogContent aria-describedby={undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('sendConfirm.title')}</AlertDialogTitle>
        </AlertDialogHeader>
        <ul className="send-confirm-files">
          {shown.map((name, index) => (
            <li key={`${index}-${name}`} title={name}>{name}</li>
          ))}
          {names.length > shown.length && (
            <li>{t('sendConfirm.more', { count: names.length })}</li>
          )}
        </ul>
        <label className="send-confirm-trust">
          <input
            type="checkbox"
            checked={trust}
            onChange={(event) => setTrust(event.target.checked)}
          />
          <span>{t('sendConfirm.trust')}</span>
        </label>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => onResolve(false, false)}>
            {t('common.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction variant="default" className="modal-primary-btn" onClick={() => onResolve(true, trust)}>
            {t('common.send')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** 接收方已有同名文件时的继续发送确认弹窗 */
function FileExistsConfirmDialog({
  request,
  onResolve,
}: {
  request: FileExistsConfirm | null
  onResolve: (approved: boolean) => void
}) {
  const t = useT()
  if (!request) return null
  const shown = request.names.slice(0, 5)
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onResolve(false)
      }}
    >
      <AlertDialogContent aria-describedby={undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('sendConfirm.fileExistsTitle')}</AlertDialogTitle>
        </AlertDialogHeader>
        <p className="executable-warning">
          {t('sendConfirm.fileExistsDesc', { name: request.peerName })}
        </p>
        <ul className="send-confirm-files">
          {shown.map((name, index) => (
            <li key={`${index}-${name}`} title={name}>{name}</li>
          ))}
          {request.names.length > shown.length && (
            <li>{t('sendConfirm.more', { count: request.names.length })}</li>
          )}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => onResolve(false)}>
            {t('common.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction variant="default" className="modal-primary-btn" onClick={() => onResolve(true)}>
            {t('sendConfirm.continue')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** 打开可执行文件前的安全确认弹窗 */
function ExecutableConfirmDialog({
  request,
  onResolve,
}: {
  request: { path: string; name: string } | null
  onResolve: (approved: boolean) => void
}) {
  const t = useT()
  if (!request) return null
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onResolve(false)
      }}
    >
      <AlertDialogContent aria-describedby={undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <ShieldAlert size={16} />
            {t('security.executableTitle')}
          </AlertDialogTitle>
        </AlertDialogHeader>
        <p className="executable-warning">
          {t('security.executableDesc', { name: request.name })}
        </p>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => onResolve(false)}>
            {t('common.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className="modal-danger-btn"
            onClick={() => onResolve(true)}
          >
            {t('security.runAnyway')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** 处理右键菜单「分享到其他设备」的请求：在应用内选择设备并发送 */
function ContextShareBridge({ onSend }: { onSend: (peerId: string, paths: string[]) => void }) {
  const t = useT()
  const { pickDevice } = useDevicePicker()
  const sendRef = useRef(onSend)
  const shareTakenRef = useRef(false)
  sendRef.current = onSend

  useEffect(() => {
    let alive = true
    const stops: Array<() => void> = []

    const share = async (request: ShareRequest | null) => {
      if (!alive || !request || request.paths.length === 0) return
      const peerIds = await pickDevice({
        title: t('contextShare.title'),
        description: t('contextShare.desc'),
      })
      if (alive && peerIds) peerIds.forEach((peerId) => sendRef.current(peerId, request.paths))
    }

    const take = () => {
      void api.takePendingShare().then(share).catch(() => {})
    }

    // 启动检查只做一次：StrictMode 双挂载会重复取走同一个分享请求
    if (!shareTakenRef.current) {
      shareTakenRef.current = true
      take()
    }
    // 右键分享事件已并入 lan-event，复用同一个底层监听，减少一次事件注册
    void listen<{ event: string; payload: unknown }>('lan-event', (event) => {
      if (event.payload?.event === 'context-share-pick') {
        take()
      }
    }).then((stop) => {
      // 卸载后才注册完成时立刻注销，避免 handler 残留在共享监听上
      if (alive) stops.push(stop)
      else stop()
    })

    return () => {
      alive = false
      stops.forEach((stop) => stop())
    }
  }, [pickDevice])

  return null
}

/** 应用外壳：标题栏 + 窗口框架，各分支共用同一层 Provider */
function AppFrame({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider delayDuration={180}>
      <div className="flex h-full min-h-0 w-full flex-col overflow-hidden">
        <TitleBar />
        {children}
      </div>
    </TooltipProvider>
  )
}

/** 主区域面板；聊天由 useLanLink 的 activePeer 驱动，这里只管理其余视图 */
type Panel =
  | { type: 'favorites'; mode: 'files' | 'messages' }
  | { type: 'trash' }
  | { type: 'remote'; peerId: string | null }
  | { type: 'shared'; peerId: string }

export default function App() {
  const t = useT()
  useWindowSize()
  const lan = useLanLink()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [activeBatchSessionId, setActiveBatchSessionId] = useState<string | null>(null)
  const [openingFile, setOpeningFile] = useState(false)
  const openingTimer = useRef(0)

  const favoriteMode = panel && panel.type === 'favorites' ? panel.mode : null
  const remoteOpen = panel !== null && panel.type === 'remote'
  const remotePeerId = panel && panel.type === 'remote' ? panel.peerId : null
  const sharedPeerId = panel && panel.type === 'shared' ? panel.peerId : null
  const panelPeerId =
    panel && (panel.type === 'remote' || panel.type === 'shared') ? panel.peerId : null

  /** 聊天与收藏页共用同一份过滤结果，避免每次渲染重复计算 */
  const favoriteFileItems = useMemo(
    () =>
      lan.favoriteFiles.filter(
        (message) => message.kind !== 'text' && !isRichTextFileName(message.fileName),
      ),
    [lan.favoriteFiles],
  )

  /** 批次收藏的快照文件：仅用于输入框收藏弹层，不进入收藏页网格 */
  const composerFavoriteFiles = useMemo(() => {
    const snapshots: ChatMessage[] = lan.batchFavorites.flatMap((record) =>
      record.previewFiles.map((file) => ({
        id: file.id,
        peerId: record.peerId,
        peerName: record.peerName,
        direction: record.direction,
        kind: 'file',
        fileName: file.fileName,
        fileSize: file.fileSize,
        filePath: file.filePath,
        status: file.status as ChatMessage['status'],
        ts: file.ts,
        seq: file.seq,
        senderTs: record.senderTs,
        batchId: record.batchId,
        batchName: record.batchName,
      })),
    )
    return [...favoriteFileItems, ...snapshots].sort((a, b) => b.ts - a.ts)
  }, [favoriteFileItems, lan.batchFavorites])

  useEffect(() => () => window.clearTimeout(openingTimer.current), [])

  useEffect(() => {
    const closed = lan.remoteClosed
    if (!closed) return
    if (remoteOpen && remotePeerId === closed.peerId) {
      setPanel(null)
      lan.openChat(closed.peerId)
    }
    lan.clearRemoteClosed()
  }, [lan.remoteClosed, remoteOpen, remotePeerId, lan.openChat, lan.clearRemoteClosed])

  useEffect(() => {
    if (!remoteOpen || !remotePeerId) return
    const peerId = remotePeerId
    const timer = window.setInterval(() => {
      void lan.checkRemoteAccess(peerId)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [remoteOpen, remotePeerId, lan.checkRemoteAccess])

  /** 离开收藏视图：关闭可见标记，之后收藏变更不再自动重拉完整列表 */
  const closeFavorites = () => {
    lan.setFavoritesVisible(false)
    setPanel(null)
  }

  const markFileOpening = () => {
    setOpeningFile(true)
    window.clearTimeout(openingTimer.current)
    openingTimer.current = window.setTimeout(() => setOpeningFile(false), 1500)
  }

  if (!lan.self) {
    const configured = Boolean(lan.prefill.trim())
    if (!lan.configReady || (configured && lan.starting)) {
      return (
        <AppFrame>
          <div className="app-loading flex flex-1 flex-col items-center justify-center gap-3">
            <div className="app-loading-mark" />
            <span>{t('app.loading')}</span>
          </div>
        </AppFrame>
      )
    }
    return (
      <AppFrame>
        <NicknameView
          initialNickname={lan.prefill}
          initialDownloadDir={lan.prefillDownloadDir}
          busy={lan.starting}
          configReady={lan.configReady}
          onSubmit={(nickname, downloadDir) => void lan.start(nickname, downloadDir)}
        />
      </AppFrame>
    )
  }

  const self = lan.self
  const batchSessions = lan.batchSessions.filter((session) => !session.dismissed)
  const sharedInfo = sharedPeerId ? lan.sharedAccess[sharedPeerId] ?? null : null
  const sharedPeerName =
    sharedInfo?.peerName ??
    lan.peers.find((item) => item.id === sharedPeerId)?.nickname ??
    lan.trustedPeers.find((item) => item.id === sharedPeerId)?.nickname ??
    lan.offline.find((item) => item.id === sharedPeerId)?.name ??
    t('app.peerDevice')

  const renderMain = () => {
    if (lan.activePeer) {
      return (
        <ChatView
          peer={lan.activePeer}
          self={self}
          messages={lan.chatMessages}
          batchFiles={lan.batchFiles}
          hasMore={lan.hasMore}
          loadingMore={lan.loadingMore}
          onLoadMore={lan.loadMoreMessages}
          dragging={lan.dragging}
          dropOverComposer={lan.dragOverComposer}
          dropRequest={lan.dropRequest}
          batchSessionActions={{
            begin: lan.beginBatchSession,
            update: lan.updateBatchSession,
            drop: lan.dropBatchSession,
          }}
          onBack={() => {
            lan.closeChat()
            closeFavorites()
          }}
          onSendText={lan.sendText}
          onPickFiles={lan.pickFiles}
          onSendFiles={async (peerId, paths, viaDrop, relPaths, knownFiles, batchSessionId) => {
            await lan.sendFilesTo(peerId, paths, {
              viaDrop,
              relPaths: relPaths ?? undefined,
              knownFiles,
              existingSessionId: batchSessionId,
            })
          }}
          onOpen={(path) => {
            markFileOpening()
            lan.openFile(path)
          }}
          onFileOpening={markFileOpening}
          onReveal={lan.revealFile}
          onOpenFolder={lan.openFolder}
          onOpenPeerFolder={lan.openPeerFolder}
          onOpenUrl={lan.openUrl}
          onDelete={lan.deleteMessage}
          onDeleteMany={lan.deleteMessages}
          onDeleteBatch={lan.deleteBatch}
          onDownload={lan.downloadFile}
          onSaveAs={lan.saveAs}
          onCopyImage={lan.copyImage}
          onNativeDrag={lan.startNativeDrag}
          onToggleFavorite={lan.toggleFavorite}
          favoriteBatchIds={lan.favoriteBatchIds}
          onToggleBatchFavorite={lan.toggleBatchFavorite}
          onToggleFilesFavorite={lan.toggleFilesFavorite}
          onCancelReceive={lan.cancelReceive}
          onSetSendPaused={lan.setSendPaused}
          onSetReceivePaused={lan.setReceivePaused}
          onSetReceiveBatchPaused={lan.setReceiveBatchPaused}
          onCancelReceiveBatch={lan.cancelReceiveBatch}
          onSetSendBatchPaused={lan.setSendBatchPaused}
          onCancelSendBatch={lan.cancelSendBatch}
          onOpenBatchProgress={lan.openBatchProgress}
          onRetryBatch={lan.retryBatch}
          onSendMessages={lan.sendMessagesTo}
          onRetrySend={lan.retrySend}
          onRetryFile={lan.retryFile}
          onScanStatuses={lan.scanFileStatuses}
          onClear={lan.clearMessages}
          trustLevel={lan.trustLevelOf(lan.activePeer.id)}
          remoteAccess={lan.remoteAccess[lan.activePeer.id] ?? null}
          onOpenRemoteFiles={(peerId) => {
            lan.closeChat()
            closeFavorites()
            setPanel({ type: 'remote', peerId })
            if (!lan.remoteAccess[peerId]) void lan.startRemoteAccess(peerId)
          }}
          onStopRemoteAccess={(peerId) => void lan.stopRemoteAccess(peerId)}
          sharedAccess={lan.sharedAccess[lan.activePeer.id] ?? null}
          notices={lan.systemNotices[lan.activePeer.id] ?? []}
          onOpenSharedAccess={(peerId) => {
            lan.closeChat()
            closeFavorites()
            setPanel({ type: 'shared', peerId })
          }}
          favoriteFiles={composerFavoriteFiles}
          favoriteNotes={lan.notes}
          onRequestFavorites={() => void lan.ensureFavoritesLoaded()}
        />
      )
    }

    if (panel?.type === 'favorites') {
      return (
        <FavoriteFilesView
          mode={panel.mode}
          files={favoriteFileItems}
          batchFavorites={lan.batchFavorites}
          favoriteMessages={lan.favoriteFiles}
          notes={lan.notes}
          onUnfavoriteFiles={(ids) => void lan.unfavoriteMessages(ids)}
          onUnfavoriteBatches={(batchIds) => void lan.unfavoriteBatches(batchIds)}
          onOpen={(path) => {
            markFileOpening()
            lan.openFile(path)
          }}
          onFileOpening={markFileOpening}
          onReveal={lan.revealFile}
          onToggleFavorite={lan.toggleFavorite}
          onSendMessages={lan.sendMessagesTo}
          onCreateNote={(title, content, color) => void lan.createNote(title, content, color)}
          onUpdateNote={(id, title, content, color) =>
            void lan.updateNote(id, title, content, color)
          }
          onDeleteNote={(note) => void lan.deleteNote(note)}
          onChangeNoteColor={(id, color) => void lan.changeNoteColor(id, color)}
          onReorderNotes={lan.reorderNotes}
          onDownload={lan.downloadFile}
          onNativeDrag={lan.startNativeDrag}
          onRetryFile={lan.retryFile}
          onScanStatuses={lan.scanFileStatuses}
          onOpenUrl={lan.openUrl}
        />
      )
    }

    if (panel?.type === 'trash') {
      return (
        <TrashView
          onChanged={() => void lan.refreshSummary()}
          onToast={lan.showToast}
          cleanupTasks={lan.trashCleanupTasks}
          onCancelCleanup={lan.cancelTrashCleanup}
        />
      )
    }

    if (panel?.type === 'remote') {
      return (
        <RemoteFilesView
          peers={lan.peers}
          trustedPeers={lan.trustedPeers}
          selectedPeerId={panel.peerId}
          remoteAccess={lan.remoteAccess}
          onStartRemoteAccess={(peerId) => void lan.startRemoteAccess(peerId)}
          onRequestReselect={(peerId) => void lan.requestRemoteReselect(peerId)}
          onStopRemoteAccess={(peerId) => void lan.stopRemoteAccess(peerId)}
          onListRemoteAccess={lan.listRemoteAccess}
          onPreviewUrl={lan.remoteAccessPreviewUrl}
          onDownloadRemoteFile={lan.downloadRemoteFile}
          onOpenRemote={lan.openRemoteFile}
          onStartRemoteDownload={lan.startRemoteDownload}
          onStartSelectionDownload={lan.startRemoteSelectionDownload}
          onZipDownload={lan.downloadRemoteSelection}
          onPrepareDrag={lan.prepareRemoteDrag}
          onOpenFile={lan.openFile}
          onNativeDrag={(paths) =>
            lan.startNativeDrag(paths, false, () => void api.cleanupDragStaging(paths))
          }
          onToast={lan.showToast}
          onSaveAs={lan.saveAs}
          remoteTasks={Object.values(lan.remoteDownloads)}
          onPauseDownload={lan.pauseRemoteDownload}
          onResumeDownload={lan.resumeRemoteDownload}
          onCancelDownload={lan.cancelRemoteDownload}
          onDismissDownload={lan.dismissRemoteDownload}
          onBack={() => {
            if (panel.peerId) lan.openChat(panel.peerId)
            setPanel(null)
          }}
        />
      )
    }

    if (panel?.type === 'shared') {
      return (
        <SharedAccessView
          peerId={panel.peerId}
          peerName={sharedPeerName}
          roots={sharedInfo?.roots ?? []}
          sharing={Boolean(sharedInfo)}
          activity={lan.sharedActivity}
          downloads={Object.values(lan.sharedDownloads)}
          onPauseDownload={lan.pauseSharedDownload}
          onResumeDownload={lan.resumeSharedDownload}
          onCancelDownload={lan.cancelSharedDownload}
          onDismissDownload={lan.dismissSharedDownload}
          onDisconnect={(peerId) => {
            void lan.disconnectSharedAccess(peerId)
            setPanel(null)
            lan.openChat(peerId)
          }}
          onBack={() => {
            if (panel.peerId) lan.openChat(panel.peerId)
            setPanel(null)
          }}
        />
      )
    }

    return <EmptyStateView />
  }

  return (
    <AppFrame>
      <TransferActionLockProvider>
      <DevicePickerProvider
        peers={lan.peers}
        trustedPeers={lan.trustedPeers}
        offline={lan.offline}
        shadowPeers={lan.shadowPeers}
      >
        <ContextShareBridge
          onSend={(peerId, paths) => void lan.sendFilesTo(peerId, paths)}
        />
        <div className={`app-shell${lan.activePeer || panel ? ' chat-open' : ''}`}>
          <SidebarView
            self={lan.self}
            onlineDevices={lan.peers}
            trustedPeers={lan.trustedPeers}
            offline={lan.offline}
            activePeerId={lan.activePeerId ?? panelPeerId}
            externalDragPeerId={lan.dragOverPeerId}
            externalDragSection={lan.dragOverSection}
            externalDragOverSidebar={lan.dragOverSidebar}
            unread={lan.unread}
            transferringPeerIds={Object.keys(lan.sharedAccess)}
            remoteControlPeerIds={[
              ...Object.keys(lan.sharedAccess),
              ...Object.entries(lan.remoteAccess)
                .filter(([, session]) => session.status === 'granted')
                .map(([peerId]) => peerId),
            ]}
            favoriteMode={favoriteMode}
            favoriteFileCount={lan.summary?.favoriteFiles ?? 0}
            favoriteMessageCount={lan.summary?.notes ?? 0}
            trashOpen={panel?.type === 'trash'}
            trashCount={lan.summary?.trash ?? 0}
            onOpenTrash={() => {
              lan.setFavoritesVisible(false)
              lan.closeChat()
              setPanel({ type: 'trash' })
            }}
            onOpen={(peerId) => {
              closeFavorites()
              lan.openChat(peerId)
            }}
            onOpenFavoriteFiles={() => {
              lan.closeChat()
              void lan.ensureFavoritesLoaded()
              setPanel({ type: 'favorites', mode: 'files' })
            }}
            onOpenFavoriteMessages={() => {
              lan.closeChat()
              void lan.ensureFavoritesLoaded()
              setPanel({ type: 'favorites', mode: 'messages' })
            }}
            onDropFiles={(peerId, paths) => {
              closeFavorites()
              lan.openChat(peerId)
              void lan.sendFilesTo(peerId, paths, { viaDrop: true })
            }}
            onSetTrust={(peerId, nickname, level) => void lan.setTrustLevel(peerId, nickname, level)}
            aliases={lan.aliases}
            onSetAlias={lan.setDeviceAlias}
            onStartAbsoluteTrust={(peerId, nickname) => void lan.startAbsoluteTrust(peerId, nickname)}
            onOpenSharedFiles={(peerId) => {
              lan.closeChat()
              closeFavorites()
              setPanel({ type: 'remote', peerId })
              if (!lan.remoteAccess[peerId]) void lan.startRemoteAccess(peerId)
            }}
            shadowPeers={lan.shadowPeers}
            onCreateShadow={lan.createShadowDevice}
            onDeleteShadow={lan.deleteShadowDevice}
            onReorderShadow={lan.reorderShadowDevice}
            onToggleShadowPin={lan.toggleShadowPin}
            onDeleteOffline={lan.deleteOfflineConversation}
            onRefresh={lan.refreshPeers}
            onOpenSettings={() => setSettingsOpen(true)}
          />

          <main className="chat-area">{renderMain()}</main>

          {lan.toast && (
            <div
              className="fixed bottom-[calc(24px+env(safe-area-inset-bottom))] left-1/2 z-[1000] max-w-[min(560px,80vw)] -translate-x-1/2 rounded-[12px] border border-border bg-glass-strong px-3.5 py-2.5 text-center text-xs text-foreground shadow-menu backdrop-blur-[20px] animate-[toast-in_320ms_var(--spring)_both]"
              role="status"
              aria-live="polite"
            >
              {lan.toast}
            </div>
          )}

          {batchSessions.length > 0 && (
            <BatchSendDialog
              sessions={batchSessions}
              activeId={activeBatchSessionId ?? undefined}
              summaries={lan.batchFiles}
              queue={lan.uploadQueue}
              peers={lan.peers}
              onSelect={setActiveBatchSessionId}
              onCancel={(sessionId) => lan.cancelBatchSend(sessionId)}
              onSetPaused={(batchId, paused) => lan.setSendBatchPaused(batchId, paused)}
              onClose={(sessionId) => {
                setActiveBatchSessionId(null)
                lan.closeBatchSend(sessionId)
              }}
            />
          )}

          {openingFile && (
            <div className="file-opening-overlay" role="status" aria-live="polite">
              <span className="fixed bottom-[calc(24px+env(safe-area-inset-bottom))] left-1/2 z-[1000] max-w-[min(560px,80vw)] -translate-x-1/2 rounded-[12px] border border-border bg-glass-strong px-3.5 py-2.5 text-center text-xs text-foreground shadow-menu backdrop-blur-[20px] animate-[toast-in_320ms_var(--spring)_both]">{t('app.openingFile')}</span>
            </div>
          )}

          <SendConfirmDialog
            request={lan.fileSendConfirm}
            onResolve={(approved, trust) => void lan.resolveFileSendConfirm(approved, trust)}
          />

          <FileExistsConfirmDialog
            request={lan.fileExistsConfirm}
            onResolve={(approved) => void lan.resolveFileExistsConfirm(approved)}
          />

          <ExecutableConfirmDialog
            request={lan.executableOpen}
            onResolve={lan.resolveExecutableOpen}
          />

          <AbsoluteTrustDialog
            state={lan.trustPairing}
            onCancel={() => void lan.cancelAbsoluteTrust()}
            onClose={lan.closeAbsoluteTrust}
          />

          <TrustRequestDialog
            request={lan.trustIncoming}
            onSubmit={(code, accept) =>
              lan.respondTrustRequest(lan.trustIncoming?.requestId ?? '', code, accept)
            }
          />

          <RemoteAccessRequestDialog
            request={lan.accessIncoming}
            onSubmit={lan.respondAccessRequest}
          />

          <SharedAccessBanner
            items={Object.entries(lan.sharedAccess).map(([peerId, item]) => ({
              peerId,
              ...item,
            }))}
            onDisconnect={(peerId) => void lan.disconnectSharedAccess(peerId)}
          />

          <SettingsView
            open={settingsOpen}
            nickname={lan.self.nickname}
            deviceCode={deviceCode(lan.self.id)}
            downloadDir={lan.self.downloadDir}
            onClose={() => setSettingsOpen(false)}
            onSave={async (path, nickname) => {
              await lan.setDownloadDir(path)
              if (nickname !== self.nickname) await lan.setNickname(nickname)
            }}
            onReset={(deleteFiles) => {
              setSettingsOpen(false)
              void lan.resetApp(deleteFiles)
            }}
            onOpenDir={() => {
              setSettingsOpen(false)
              lan.openDownloadDir()
            }}
          />
        </div>
      </DevicePickerProvider>
      </TransferActionLockProvider>
    </AppFrame>
  )
}
