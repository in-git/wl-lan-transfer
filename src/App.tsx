import { useState } from 'react'
import ChatPanel from './components/ChatPanel'
import EmptyState from './components/EmptyState'
import NicknameScreen from './components/NicknameScreen'
import SettingsSheet from './components/SettingsSheet'
import Sidebar from './components/Sidebar'
import { TooltipProvider } from './components/ui/tooltip'
import { deviceCode } from './lib/device'
import { useLanLink } from './hooks/useLanLink'
import { useWindowSize } from './hooks/useWindowSize'

export default function App() {
  useWindowSize()
  const lan = useLanLink()
  const [settingsOpen, setSettingsOpen] = useState(false)

  if (!lan.self) {
    return (
      <TooltipProvider delayDuration={180}>
        <NicknameScreen
          initialNickname={lan.prefill}
          initialDownloadDir={lan.prefillDownloadDir}
          busy={lan.starting}
          configReady={lan.configReady}
          onSubmit={(nickname, downloadDir) => void lan.start(nickname, downloadDir)}
        />
      </TooltipProvider>
    )
  }

  const self = lan.self

  return (
    <TooltipProvider delayDuration={180}>
    <div className={`app-shell${lan.activePeer ? ' chat-open' : ''}`}>
      <Sidebar
        self={lan.self}
        peers={lan.peers}
        offline={lan.offline}
        activePeerId={lan.activePeerId}
        unread={lan.unread}
        onOpen={lan.openChat}
        onRefresh={lan.refreshPeers}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main className="chat-area">
        {lan.activePeer ? (
          <ChatPanel
            peer={lan.activePeer}
            self={lan.self}
            messages={lan.byPeer[lan.activePeer.id] ?? []}
            dragging={lan.dragging}
            onBack={lan.closeChat}
            onSendText={lan.sendText}
            onPickFiles={lan.pickFiles}
            onOpen={lan.openFile}
            onReveal={lan.revealFile}
            onOpenDownloadDir={lan.openDownloadDir}
            onOpenUrl={lan.openUrl}
          />
        ) : (
          <EmptyState />
        )}
      </main>

      {lan.toast && <div className="toast">{lan.toast}</div>}

      <SettingsSheet
        open={settingsOpen}
        nickname={lan.self.nickname}
        deviceCode={deviceCode(lan.self.id)}
        downloadDir={lan.self.downloadDir}
        onClose={() => setSettingsOpen(false)}
        onSave={async (path, nickname) => {
          await lan.setDownloadDir(path)
          if (nickname !== self.nickname) await lan.setNickname(nickname)
        }}
        onOpenDir={() => {
          setSettingsOpen(false)
          lan.openDownloadDir()
        }}
      />
    </div>
    </TooltipProvider>
  )
}
