import { CircleStop, Eye, FolderOpen, Loader2, Monitor, Search, Trash2, X } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { IconBack } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { useT } from '../../i18n'
import { isShadowPeer } from '../../lib/shadowPeers'
import type { ConversationTarget, RemoteAccessSessionState } from '../../types'

interface ChatHeaderProps {
  peer: ConversationTarget
  hasMessages: boolean
  trustLevel: number
  remoteAccess: RemoteAccessSessionState | null
  accessLeft: number
  sharedAccess: { peerName: string; roots: string[] } | null
  searchOpen: boolean
  searchQuery: string
  searchActive: boolean
  searchCount: number
  onBack: () => void
  onToggleSearch: () => void
  onSearchQueryChange: (value: string) => void
  onCloseSearch: () => void
  onRequestClear: () => void
  onOpenDownloadDir: () => void
  onOpenRemoteFiles: (peerId: string) => void
  onStopRemoteAccess: (peerId: string) => void
  onOpenSharedAccess: (peerId: string) => void
}

export default function ChatHeader({
  peer,
  hasMessages,
  trustLevel,
  remoteAccess,
  accessLeft,
  sharedAccess,
  searchOpen,
  searchQuery,
  searchActive,
  searchCount,
  onBack,
  onToggleSearch,
  onSearchQueryChange,
  onCloseSearch,
  onRequestClear,
  onOpenDownloadDir,
  onOpenRemoteFiles,
  onStopRemoteAccess,
  onOpenSharedAccess,
}: ChatHeaderProps) {
  const t = useT()
  const accessActive = remoteAccess?.status === 'granted'
  const accessPending = remoteAccess?.status === 'pending'

  return (
    <>
      <header className="chat-header">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="chat-back" aria-label={t('chat.backToDevices')} onClick={onBack}>
              <IconBack size={22} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('chat.back')}</TooltipContent>
        </Tooltip>
        <div className="chat-peer">
          <Avatar
            name={peer.name}
            size={42}
            status={peer.online ? 'online' : 'offline'}
            platform={
              isShadowPeer(peer.id)
                ? undefined
                : (peer.platform ?? (/^\d{6,12}$/.test(peer.id) ? 'android' : 'windows'))
            }
          />
          <div>
            <div className="chat-peer-name">{peer.name}</div>
            <div className="chat-peer-sub">
              {isShadowPeer(peer.id)
                ? t('sidebar.shadowHint')
                : peer.online
                  ? t('chat.onlineIp', { address: `${peer.ip}:${peer.port}` })
                  : t('chat.offlineAutoSend')}
            </div>
          </div>
        </div>
        <div className="chat-actions">
          {trustLevel >= 2 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('chat.sharedMonitor')}
                  className={`chat-remote-icon${sharedAccess ? ' shared-active' : ''}`}
                  onClick={() => onOpenSharedAccess(peer.id)}
                >
                  <Eye size={17} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('chat.viewSharedMonitor')}</TooltipContent>
            </Tooltip>
          )}
          {trustLevel >= 2 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('chat.remoteAccess')}
                  className={`chat-remote-icon${accessActive ? ' active' : ''}`}
                  disabled={!peer.online && !accessActive && !accessPending}
                  onClick={() => onOpenRemoteFiles(peer.id)}
                >
                  {accessPending ? (
                    <Loader2 size={17} className="spin" />
                  ) : (
                    <Monitor size={17} />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {accessPending
                  ? `${t('remote.waitingConfirm', { name: peer.name })} · ${t('format.seconds', { n: accessLeft })}`
                  : accessActive
                    ? t('chat.openRemoteFiles')
                    : peer.online
                      ? t('chat.remoteFiles')
                      : t('chat.peerOffline')}
              </TooltipContent>
            </Tooltip>
          )}
          {accessActive && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('chat.disconnectRemote')}
                  className="chat-stop-icon"
                  onClick={() => onStopRemoteAccess(peer.id)}
                >
                  <CircleStop size={17} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('chat.disconnectRemote')}</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('remote.openFolder')}
                onClick={onOpenDownloadDir}
              >
                <FolderOpen size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('remote.openFolder')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('chat.searchHistory')}
                onClick={onToggleSearch}
              >
                <Search size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('chat.search')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('chat.clearCurrentHistory')}
                disabled={!hasMessages}
                onClick={onRequestClear}
              >
                <Trash2 size={17} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('chat.clearHistory')}</TooltipContent>
          </Tooltip>
        </div>
      </header>

      {searchOpen && (
        <div className="chat-search-bar">
          <Search size={15} className="chat-search-icon" />
          <input
            autoFocus
            className="chat-search-input"
            value={searchQuery}
            placeholder={t('chat.searchHistory')}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onCloseSearch()
            }}
          />
          {searchActive && <span className="chat-search-count">{t('chat.searchResultCount', { count: searchCount })}</span>}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('chat.closeSearch')}
            onClick={onCloseSearch}
          >
            <X size={15} />
          </Button>
        </div>
      )}
    </>
  )
}
