import { useState } from 'react'
import ChatView from './views/chat'
import EmptyStateView from './views/empty-state'
import ImportantFilesView from './views/important-files'
import NicknameView from './views/nickname'
import SettingsView from './views/settings'
import SidebarView from './views/sidebar'
import TitleBar from './views/title-bar'
import { TooltipProvider } from './components/ui/tooltip'
import { DevicePickerProvider } from './components/DevicePicker'
import { deviceCode } from './lib/device'
import { useLanLink } from './hooks/useLanLink'
import { useWindowSize } from './hooks/useWindowSize'

export default function App() {
  useWindowSize()
  const lan = useLanLink()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [importantOpen, setImportantOpen] = useState(false)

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
    <div className="app-frame">
      <TitleBar />
      <div className={`app-shell${lan.activePeer || importantOpen ? ' chat-open' : ''}`}>
      <SidebarView
        self={lan.self}
        peers={lan.peers}
        offline={lan.offline}
        activePeerId={lan.activePeerId}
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
            onOpen={lan.openFile}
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
          />
        ) : importantOpen ? (
          <ImportantFilesView
            files={lan.starredFiles}
            onOpen={lan.openFile}
            onReveal={lan.revealFile}
            onToggleStar={(id) => void lan.toggleStar(id)}
            onNativeDrag={lan.startNativeDrag}
          />
        ) : (
          <EmptyStateView />
        )}
      </main>

      {lan.toast && <div className="toast">{lan.toast}</div>}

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
