import { useEffect, useRef, useState } from 'react'
import { CircleStop, Eye, FolderOpen, LayoutGrid, Loader2, Monitor, Search, Trash2, X } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { IconBack } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { useT } from '../../i18n'
import { isShadowPeer } from '../../lib/shadowPeers'
import type { ConversationTarget, RemoteAccessSessionState } from '../../types'

type ChatActionKey = 'remote' | 'shared' | 'search' | 'folder' | 'clear'

const ACTIONS_STORAGE_KEY = 'lanlink.chatActions.visible'

const DEFAULT_ACTIONS_VISIBLE: Record<ChatActionKey, boolean> = {
  remote: false,
  shared: false,
  search: false,
  folder: true,
  clear: false,
}

function loadActionsVisible(): Record<ChatActionKey, boolean> {
  try {
    const raw = localStorage.getItem(ACTIONS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_ACTIONS_VISIBLE }
    const parsed = JSON.parse(raw) as Partial<Record<ChatActionKey, boolean>>
    return {
      remote: parsed.remote === true,
      shared: parsed.shared === true,
      search: parsed.search === true,
      folder: parsed.folder !== false,
      clear: parsed.clear === true,
    }
  } catch {
    return { ...DEFAULT_ACTIONS_VISIBLE }
  }
}

interface ChatHeaderProps {  peer: ConversationTarget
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
  onOpenPeerFolder: (peerId: string, peerName: string) => void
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
  onOpenPeerFolder,
  onOpenRemoteFiles,
  onStopRemoteAccess,
  onOpenSharedAccess,
}: ChatHeaderProps) {
  const t = useT()
  const accessActive = remoteAccess?.status === 'granted'
  const accessPending = remoteAccess?.status === 'pending'
  const [appCenterOpen, setAppCenterOpen] = useState(false)
  const [actionsVisible, setActionsVisible] = useState(loadActionsVisible)
  const appCenterRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!appCenterOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!appCenterRef.current?.contains(event.target as Node)) setAppCenterOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAppCenterOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [appCenterOpen])

  const toggleActionVisible = (key: ChatActionKey) => {
    setActionsVisible((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      localStorage.setItem(ACTIONS_STORAGE_KEY, JSON.stringify(next))
      return next
    })
  }

  const remoteDisabled = !peer.online && !accessActive && !accessPending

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
          {trustLevel >= 2 && actionsVisible.shared && (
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
          {trustLevel >= 2 && (actionsVisible.remote || accessPending || accessActive) && (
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
          {actionsVisible.folder && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('remote.openFolder')}
                  onClick={() => onOpenPeerFolder(peer.id, peer.name)}
                >
                  <FolderOpen size={17} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('remote.openFolder')}</TooltipContent>
            </Tooltip>
          )}
          {actionsVisible.search && (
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
          )}
          {actionsVisible.clear && (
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
          )}
          <div className="chat-appcenter" ref={appCenterRef}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('chat.appCenter')}
                  aria-expanded={appCenterOpen}
                  className={`chat-appcenter-btn${appCenterOpen ? ' active' : ''}`}
                  onClick={() => setAppCenterOpen((open) => !open)}
                >
                  <LayoutGrid size={17} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('chat.appCenter')}</TooltipContent>
            </Tooltip>
            {appCenterOpen && (
              <div className="chat-appcenter-menu">
                <span className="chat-appcenter-title">{t('chat.appCenter')}</span>
                <div className="chat-appcenter-grid">
                  {trustLevel >= 2 && (
                    <div className="chat-app-tile">
                      <button
                        className="chat-app-tile-open"
                        disabled={remoteDisabled}
                        onClick={() => {
                          setAppCenterOpen(false)
                          onOpenRemoteFiles(peer.id)
                        }}
                      >
                        <span className="chat-app-tile-icon">
                          <Monitor size={17} />
                        </span>
                        <span className="chat-app-tile-label">{t('chat.remoteFiles')}</span>
                      </button>
                      <button
                        className={`chat-app-badge${actionsVisible.remote ? '' : ' is-off'}`}
                        aria-pressed={actionsVisible.remote}
                        aria-label={
                          actionsVisible.remote ? t('chat.appCenter.hide') : t('chat.appCenter.show')
                        }
                        onClick={() => toggleActionVisible('remote')}
                      >
                        {actionsVisible.remote ? '−' : '＋'}
                      </button>
                    </div>
                  )}
                  {trustLevel >= 2 && (
                    <div className="chat-app-tile">
                      <button
                        className="chat-app-tile-open"
                        onClick={() => {
                          setAppCenterOpen(false)
                          onOpenSharedAccess(peer.id)
                        }}
                      >
                        <span className="chat-app-tile-icon">
                          <Eye size={17} />
                        </span>
                        <span className="chat-app-tile-label">{t('chat.sharedMonitor')}</span>
                      </button>
                      <button
                        className={`chat-app-badge${actionsVisible.shared ? '' : ' is-off'}`}
                        aria-pressed={actionsVisible.shared}
                        aria-label={
                          actionsVisible.shared ? t('chat.appCenter.hide') : t('chat.appCenter.show')
                        }
                        onClick={() => toggleActionVisible('shared')}
                      >
                        {actionsVisible.shared ? '−' : '＋'}
                      </button>
                    </div>
                  )}
                  <div className="chat-app-tile">
                    <button
                      className="chat-app-tile-open"
                      onClick={() => {
                        setAppCenterOpen(false)
                        onToggleSearch()
                      }}
                    >
                      <span className="chat-app-tile-icon">
                        <Search size={17} />
                      </span>
                      <span className="chat-app-tile-label">{t('chat.search')}</span>
                    </button>
                    <button
                      className={`chat-app-badge${actionsVisible.search ? '' : ' is-off'}`}
                      aria-pressed={actionsVisible.search}
                      aria-label={
                        actionsVisible.search ? t('chat.appCenter.hide') : t('chat.appCenter.show')
                      }
                      onClick={() => toggleActionVisible('search')}
                    >
                      {actionsVisible.search ? '−' : '＋'}
                    </button>
                  </div>
                  <div className="chat-app-tile">
                    <button
                      className="chat-app-tile-open"
                      onClick={() => {
                        setAppCenterOpen(false)
                        onOpenPeerFolder(peer.id, peer.name)
                      }}
                    >
                      <span className="chat-app-tile-icon">
                        <FolderOpen size={17} />
                      </span>
                      <span className="chat-app-tile-label">{t('remote.openFolder')}</span>
                    </button>
                    <button
                      className={`chat-app-badge${actionsVisible.folder ? '' : ' is-off'}`}
                      aria-pressed={actionsVisible.folder}
                      aria-label={
                        actionsVisible.folder ? t('chat.appCenter.hide') : t('chat.appCenter.show')
                      }
                      onClick={() => toggleActionVisible('folder')}
                    >
                      {actionsVisible.folder ? '−' : '＋'}
                    </button>
                  </div>
                  <div className="chat-app-tile">
                    <button
                      className="chat-app-tile-open"
                      disabled={!hasMessages}
                      onClick={() => {
                        setAppCenterOpen(false)
                        onRequestClear()
                      }}
                    >
                      <span className="chat-app-tile-icon">
                        <Trash2 size={17} />
                      </span>
                      <span className="chat-app-tile-label">{t('chat.clearHistory')}</span>
                    </button>
                    <button
                      className={`chat-app-badge${actionsVisible.clear ? '' : ' is-off'}`}
                      aria-pressed={actionsVisible.clear}
                      aria-label={
                        actionsVisible.clear ? t('chat.appCenter.hide') : t('chat.appCenter.show')
                      }
                      onClick={() => toggleActionVisible('clear')}
                    >
                      {actionsVisible.clear ? '−' : '＋'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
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
