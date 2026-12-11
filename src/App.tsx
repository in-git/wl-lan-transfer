import { useEffect, useRef, useState } from 'react'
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
import TranslationView from './views/translation'
import TitleBar from './views/title-bar'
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
import { AbsoluteTrustDialog, TrustRequestDialog } from './components/TrustDialogs'
import { RemoteAccessRequestDialog } from './components/RemoteAccessRequestDialog'
import { SharedAccessBanner } from './components/SharedAccessBanner'
import { DevicePickerProvider, useDevicePicker } from './components/DevicePicker'
import { deviceCode } from './lib/device'
import { isRichTextFileName } from './lib/richHtml'
import { api } from './lib/api'
import { useT } from './i18n'
import { useLanLink } from './hooks/useLanLink'
import { useWindowSize } from './hooks/useWindowSize'
import type { FileSendConfirm, ShareRequest } from './types'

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

/** 处理右键菜单「分享到其他设备」的请求：选择设备并发送 */
function ContextShareBridge({
  onSend,
  onSent,
}: {
  onSend: (peerId: string, paths: string[]) => void
  onSent: (peerId: string) => void
}) {
  const t = useT()
  const { pickDevice } = useDevicePicker()
  const sendRef = useRef(onSend)
  const sentRef = useRef(onSent)
  const shareTakenRef = useRef(false)
  sendRef.current = onSend
  sentRef.current = onSent

  useEffect(() => {
    let alive = true
    const stops: Array<() => void> = []

    const share = async (request: ShareRequest | null) => {
      if (!alive || !request || request.paths.length === 0) return
      if (request.peerId) {
        sendRef.current(request.peerId, request.paths)
        return
      }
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
      const name = event.payload?.event
      if (name === 'context-share-pick') {
        take()
      } else if (name === 'context-share-sent') {
        const payload = event.payload.payload as { peerId?: string } | null
        if (payload?.peerId) sentRef.current(payload.peerId)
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

export default function App() {
  const t = useT()
  useWindowSize()
  const lan = useLanLink()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [favoriteMode, setFavoriteMode] = useState<'files' | 'messages' | null>(null)
  const [remoteOpen, setRemoteOpen] = useState(false)
  const [remotePeerId, setRemotePeerId] = useState<string | null>(null)
  const [sharedOpen, setSharedOpen] = useState(false)
  const [sharedPeerId, setSharedPeerId] = useState<string | null>(null)
  const [translationOpen, setTranslationOpen] = useState(false)
  const [openingFile, setOpeningFile] = useState(false)
  const openingTimer = useRef(0)

  useEffect(() => () => window.clearTimeout(openingTimer.current), [])

  useEffect(() => {
    const closed = lan.remoteClosed
    if (!closed) return
    if (remoteOpen && remotePeerId === closed.peerId) {
      setRemoteOpen(false)
      setRemotePeerId(null)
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
    setFavoriteMode(null)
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
        <TooltipProvider delayDuration={180}>
          <div className="app-frame">
            <TitleBar />
            <div className="app-loading">
              <div className="app-loading-mark" />
              <span>{t('app.loading')}</span>
            </div>
          </div>
        </TooltipProvider>
      )
    }
    return (
      <TooltipProvider delayDuration={180}>
        <div className="app-frame">
          <TitleBar />
          <NicknameView
            initialNickname={lan.prefill}
            initialDownloadDir={lan.prefillDownloadDir}
            busy={lan.starting}
            configReady={lan.configReady}
            onSubmit={(nickname, downloadDir) => void lan.start(nickname, downloadDir)}
          />
        </div>
      </TooltipProvider>
    )
  }

  const self = lan.self
  const sharedInfo = sharedPeerId ? lan.sharedAccess[sharedPeerId] ?? null : null
  const sharedPeerName =
    sharedInfo?.peerName ??
    lan.peers.find((item) => item.id === sharedPeerId)?.nickname ??
    lan.trustedPeers.find((item) => item.id === sharedPeerId)?.nickname ??
    lan.offline.find((item) => item.id === sharedPeerId)?.name ??
    t('app.peerDevice')

  return (
    <TooltipProvider delayDuration={180}>
    <DevicePickerProvider
      peers={lan.peers}
      trustedPeers={lan.trustedPeers}
      offline={lan.offline}
      shadowPeers={lan.shadowPeers}
    >
    <ContextShareBridge
      onSend={(peerId, paths) => void lan.sendFilesTo(peerId, paths)}
      onSent={(peerId) => lan.openChat(peerId)}
    />
    <div className="app-frame">
      <TitleBar />
      <div
        className={`app-shell${
          lan.activePeer || favoriteMode || remoteOpen || sharedOpen || translationOpen
            ? ' chat-open'
            : ''
        }`}
      >
      <SidebarView
        self={lan.self}
        onlineDevices={lan.peers}
        trustedPeers={lan.trustedPeers}
        offline={lan.offline}
        activePeerId={
          lan.activePeerId ?? (remoteOpen ? remotePeerId : sharedOpen ? sharedPeerId : null)
        }
        externalDragPeerId={lan.dragOverPeerId}
        externalDragSection={lan.dragOverSection}
        externalDragOverSidebar={lan.dragOverSidebar}
        unread={lan.unread}
        transferringPeerIds={Object.keys(lan.sharedAccess)}
        favoriteMode={favoriteMode}
        favoriteFileCount={lan.summary?.favoriteFiles ?? 0}
        favoriteMessageCount={lan.summary?.notes ?? 0}
        onOpen={(peerId) => {
          closeFavorites()
          setRemoteOpen(false)
          setSharedOpen(false)
          setTranslationOpen(false)
          lan.openChat(peerId)
        }}
        onOpenFavoriteFiles={() => {
          lan.closeChat()
          setRemoteOpen(false)
          setSharedOpen(false)
          setTranslationOpen(false)
          void lan.ensureFavoritesLoaded()
          setFavoriteMode('files')
        }}
        onOpenFavoriteMessages={() => {
          lan.closeChat()
          setRemoteOpen(false)
          setSharedOpen(false)
          setTranslationOpen(false)
          void lan.ensureFavoritesLoaded()
          setFavoriteMode('messages')
        }}
        onDropFiles={(peerId, paths) => void lan.sendFilesTo(peerId, paths)}
        onSetTrust={(peerId, nickname, level) => void lan.setTrustLevel(peerId, nickname, level)}
        aliases={lan.aliases}
        onSetAlias={lan.setDeviceAlias}
        onStartAbsoluteTrust={(peerId, nickname) => void lan.startAbsoluteTrust(peerId, nickname)}
        onOpenSharedFiles={(peerId) => {
          lan.closeChat()
          closeFavorites()
          setRemoteOpen(false)
          setSharedOpen(false)
          setTranslationOpen(false)
          setRemotePeerId(peerId)
          setRemoteOpen(true)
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

      <main className="chat-area">
        {lan.activePeer ? (
          <ChatView
            peer={lan.activePeer}
            self={lan.self}
            messages={lan.chatMessages}
            batchFiles={lan.batchFiles}
            hasMore={lan.hasMore}
            loadingMore={lan.loadingMore}
            onLoadMore={lan.loadMoreMessages}
            dragging={lan.dragging}
            dropOverComposer={lan.dragOverComposer}
            dropRequest={lan.dropRequest}
            onBack={() => {
              lan.closeChat()
              closeFavorites()
              setRemoteOpen(false)
              setSharedOpen(false)
            }}
            onSendText={lan.sendText}
            onPickFiles={lan.pickFiles}
            onSendFiles={lan.sendFilesTo}
            onOpen={(path) => {
              markFileOpening()
              lan.openFile(path)
            }}
            onFileOpening={markFileOpening}
            onReveal={lan.revealFile}
            onOpenDownloadDir={lan.openDownloadDir}
            onOpenUrl={lan.openUrl}
            onDelete={lan.deleteMessage}
            onDeleteMany={lan.deleteMessages}
            onDeleteBatch={lan.deleteBatch}
            onDownload={lan.downloadFile}
            onSaveAs={lan.saveAs}
            onCopyImage={lan.copyImage}
            onNativeDrag={lan.startNativeDrag}
            onToggleFavorite={(id) => {
              void lan.toggleFavorite(id).then(() => lan.scanFileStatuses())
            }}
            onCancelReceive={lan.cancelReceive}
            onSetSendPaused={lan.setSendPaused}
            onSetReceivePaused={lan.setReceivePaused}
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
              setSharedOpen(false)
              setRemotePeerId(peerId)
              setRemoteOpen(true)
              if (!lan.remoteAccess[peerId]) void lan.startRemoteAccess(peerId)
            }}
            onStopRemoteAccess={(peerId) => void lan.stopRemoteAccess(peerId)}
            sharedAccess={lan.sharedAccess[lan.activePeer.id] ?? null}
            notices={lan.systemNotices[lan.activePeer.id] ?? []}
            onOpenSharedAccess={(peerId) => {
              lan.closeChat()
              closeFavorites()
              setRemoteOpen(false)
              setSharedPeerId(peerId)
              setSharedOpen(true)
            }}
            favoriteFiles={lan.favoriteFiles.filter(
              (message) => message.kind !== 'text' && !isRichTextFileName(message.fileName),
            )}
            favoriteNotes={lan.notes}
          />
        ) : favoriteMode ? (
          <FavoriteFilesView
            mode={favoriteMode}
            files={lan.favoriteFiles.filter(
              (message) => message.kind !== 'text' && !isRichTextFileName(message.fileName),
            )}
            favoriteMessages={lan.favoriteFiles}
            notes={lan.notes}
            onOpen={(path) => {
              markFileOpening()
              lan.openFile(path)
            }}
            onFileOpening={markFileOpening}
            onReveal={lan.revealFile}
            onToggleFavorite={(id) => {
              void lan.toggleFavorite(id).then(() => lan.scanFileStatuses())
            }}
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
          />
        ) : remoteOpen ? (
          <RemoteFilesView
            peers={lan.peers}
            trustedPeers={lan.trustedPeers}
            selectedPeerId={remotePeerId}
            remoteAccess={lan.remoteAccess}
            onStartRemoteAccess={(peerId) => void lan.startRemoteAccess(peerId)}
            onRequestReselect={(peerId) => void lan.requestRemoteReselect(peerId)}
            onStopRemoteAccess={(peerId) => void lan.stopRemoteAccess(peerId)}
            onListRemoteAccess={lan.listRemoteAccess}
            onPreviewUrl={lan.remoteAccessPreviewUrl}
            onDownloadRemoteFile={lan.downloadRemoteFile}
            onStartRemoteDownload={lan.startRemoteDownload}
            onZipDownload={lan.downloadRemoteSelection}
            onPrepareDrag={lan.prepareRemoteDrag}
            onOpenFile={lan.openFile}
            onNativeDrag={(paths) => lan.startNativeDrag(paths, false)}
            remoteTasks={Object.values(lan.remoteDownloads)}
            onPauseDownload={lan.pauseRemoteDownload}
            onResumeDownload={lan.resumeRemoteDownload}
            onCancelDownload={lan.cancelRemoteDownload}
            onDismissDownload={lan.dismissRemoteDownload}
            onBack={() => {
              if (remotePeerId) lan.openChat(remotePeerId)
              setRemoteOpen(false)
              setRemotePeerId(null)
            }}
          />
        ) : sharedOpen && sharedPeerId ? (
          <SharedAccessView
            peerId={sharedPeerId}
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
              setSharedOpen(false)
              setSharedPeerId(null)
              lan.openChat(peerId)
            }}
            onBack={() => {
              if (sharedPeerId) lan.openChat(sharedPeerId)
              setSharedOpen(false)
            }}
          />
        ) : translationOpen ? (
          <TranslationView
            onBack={() => {
              setTranslationOpen(false)
              setSettingsOpen(true)
            }}
          />
        ) : (
          <EmptyStateView />
        )}
      </main>

      {lan.toast && <div className="toast">{lan.toast}</div>}

      {openingFile && (
        <div className="file-opening-overlay" role="status" aria-live="polite">
          <span className="toast">{t('app.openingFile')}</span>
        </div>
      )}

      <SendConfirmDialog
        request={lan.fileSendConfirm}
        onResolve={(approved, trust) => void lan.resolveFileSendConfirm(approved, trust)}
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
        onReset={() => {
          setSettingsOpen(false)
          void lan.resetApp()
        }}
        onOpenDir={() => {
          setSettingsOpen(false)
          lan.openDownloadDir()
        }}
        onOpenTranslations={() => {
          setSettingsOpen(false)
          closeFavorites()
          setRemoteOpen(false)
          setSharedOpen(false)
          lan.closeChat()
          setTranslationOpen(true)
        }}
      />
      </div>
    </div>
    </DevicePickerProvider>
    </TooltipProvider>
  )
}
