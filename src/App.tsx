import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import ChatView from './views/chat'
import EmptyStateView from './views/empty-state'
import ImportantFilesView from './views/important-files'
import NicknameView from './views/nickname'
import SettingsView from './views/settings'
import SidebarView from './views/sidebar'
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
import { api } from './lib/api'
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
          <AlertDialogTitle>向陌生设备发送文件</AlertDialogTitle>
        </AlertDialogHeader>
        <ul className="send-confirm-files">
          {shown.map((name, index) => (
            <li key={`${index}-${name}`} title={name}>{name}</li>
          ))}
          {names.length > shown.length && <li>…等共 {names.length} 个文件</li>}
        </ul>
        <label className="send-confirm-trust">
          <input
            type="checkbox"
            checked={trust}
            onChange={(event) => setTrust(event.target.checked)}
          />
          <span>设为普通信任，以后不再提示</span>
        </label>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => onResolve(false, false)}>取消</AlertDialogCancel>
          <AlertDialogAction variant="default" onClick={() => onResolve(true, trust)}>
            发送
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
  const { pickDevice } = useDevicePicker()
  const sendRef = useRef(onSend)
  const sentRef = useRef(onSent)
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
      const peerId = await pickDevice({
        title: '分享到其他设备',
        description: '选择一台在线设备接收文件',
      })
      if (alive && peerId) sendRef.current(peerId, request.paths)
    }

    const take = () => {
      void api.takePendingShare().then(share).catch(() => {})
    }

    take()
    void listen('context-share-pick', take).then((stop) => stops.push(stop))
    void listen<{ peerId: string }>('context-share-sent', (event) =>
      sentRef.current(event.payload.peerId),
    ).then((stop) => stops.push(stop))

    return () => {
      alive = false
      stops.forEach((stop) => stop())
    }
  }, [pickDevice])

  return null
}

export default function App() {
  useWindowSize()
  const lan = useLanLink()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [importantOpen, setImportantOpen] = useState(false)
  const [openingFile, setOpeningFile] = useState(false)
  const openingTimer = useRef(0)

  useEffect(() => () => window.clearTimeout(openingTimer.current), [])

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
              <span>正在进入…</span>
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

  return (
    <TooltipProvider delayDuration={180}>
    <DevicePickerProvider peers={lan.peers}>
    <ContextShareBridge
      onSend={(peerId, paths) => void lan.sendFilesTo(peerId, paths)}
      onSent={(peerId) => lan.openChat(peerId)}
    />
    <div className="app-frame">
      <TitleBar />
      <div className={`app-shell${lan.activePeer || importantOpen ? ' chat-open' : ''}`}>
      <SidebarView
        self={lan.self}
        onlineDevices={lan.peers}
        trustedPeers={lan.trustedPeers}
        offline={lan.offline}
        activePeerId={lan.activePeerId}
        externalDragPeerId={lan.dragOverPeerId}
        unread={lan.unread}
        importantActive={importantOpen}
        importantCount={lan.starredFiles.length}
        onOpen={(peerId) => {
          setImportantOpen(false)
          lan.openChat(peerId)
        }}
        onOpenImportant={() => {
          lan.closeChat()
          void lan.loadStarredFiles()
          setImportantOpen(true)
        }}
        onDropFiles={(peerId, paths) => void lan.sendFilesTo(peerId, paths)}
        onSetTrust={(peerId, nickname, level) => void lan.setTrustLevel(peerId, nickname, level)}
        onStartAbsoluteTrust={(peerId, nickname) => void lan.startAbsoluteTrust(peerId, nickname)}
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
            hasMore={lan.hasMore}
            loadingMore={lan.loadingMore}
            onLoadMore={lan.loadMoreMessages}
            dragging={lan.dragging}
            dropOverComposer={lan.dragOverComposer}
            dropRequest={lan.dropRequest}
            onBack={() => {
              lan.closeChat()
              setImportantOpen(false)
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
            onDownload={lan.downloadFile}
            onSaveAs={lan.saveAs}
            onCopyImage={lan.copyImage}
            onNativeDrag={lan.startNativeDrag}
            onToggleStar={lan.toggleStar}
            onCancelReceive={lan.cancelReceive}
            onSetSendPaused={lan.setSendPaused}
            onSendMessages={lan.sendMessagesTo}
            onClear={lan.clearMessages}
            trustLevel={lan.trustLevelOf(lan.activePeer.id)}
            remoteAccess={lan.remoteAccess[lan.activePeer.id] ?? null}
            onStartRemoteAccess={(peerId) => void lan.startRemoteAccess(peerId)}
            onStopRemoteAccess={(peerId) => void lan.stopRemoteAccess(peerId)}
            onListRemoteAccess={lan.listRemoteAccess}
            onDownloadRemoteFile={lan.downloadRemoteFile}
          />
        ) : importantOpen ? (
          <ImportantFilesView
            files={lan.starredFiles}
            onOpen={(path) => {
              markFileOpening()
              lan.openFile(path)
            }}
            onFileOpening={markFileOpening}
            onReveal={lan.revealFile}
            onToggleStar={(id) => void lan.toggleStar(id)}
            onSendMessages={lan.sendMessagesTo}
            onDownload={lan.downloadFile}
            onNativeDrag={lan.startNativeDrag}
          />
        ) : (
          <EmptyStateView />
        )}
      </main>

      {lan.toast && <div className="toast">{lan.toast}</div>}

      {openingFile && (
        <div className="file-opening-overlay" role="status" aria-live="polite">
          <span className="toast">正在打开文件</span>
        </div>
      )}

      <SendConfirmDialog
        request={lan.fileSendConfirm}
        onResolve={(approved, trust) => void lan.resolveFileSendConfirm(approved, trust)}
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
      />
      </div>
    </div>
    </DevicePickerProvider>
    </TooltipProvider>
  )
}
