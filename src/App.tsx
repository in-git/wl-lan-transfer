import ChatPanel from './components/ChatPanel'
import EmptyState from './components/EmptyState'
import NicknameScreen from './components/NicknameScreen'
import Sidebar from './components/Sidebar'
import { useLanLink } from './hooks/useLanLink'

export default function App() {
  const lan = useLanLink()

  if (!lan.self) {
    return (
      <NicknameScreen
        initialNickname={lan.prefill}
        busy={lan.starting}
        onSubmit={lan.start}
      />
    )
  }

  return (
    <div className="app-shell">
      <Sidebar
        self={lan.self}
        peers={lan.peers}
        offline={lan.offline}
        activePeerId={lan.activePeerId}
        unread={lan.unread}
        onOpen={lan.openChat}
        onRefresh={lan.refreshPeers}
      />

      <main className="chat-area">
        {lan.activePeer ? (
          <ChatPanel
            peer={lan.activePeer}
            self={lan.self}
            messages={lan.byPeer[lan.activePeer.id] ?? []}
            dragging={lan.dragging}
            onSendText={lan.sendText}
            onPickFiles={lan.pickFiles}
            onOpen={lan.openFile}
            onReveal={lan.revealFile}
            onOpenDownloadDir={lan.openDownloadDir}
          />
        ) : (
          <EmptyState />
        )}
      </main>

      {lan.toast && <div className="toast">{lan.toast}</div>}
    </div>
  )
}
