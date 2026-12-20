import { useEffect, useRef, useState } from 'react'
import { CircleStop, FolderOpen, LayoutGrid, Loader2, Monitor, Search, Trash2, X } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { IconBack } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { useT } from '../../i18n'
import { isShadowPeer } from '../../lib/shadowPeers'
import type { ConversationTarget, RemoteAccessSessionState } from '../../types'

type ChatActionKey = 'remote' | 'search' | 'folder' | 'clear'

const ACTIONS_STORAGE_KEY = 'lanlink.chatActions.visible'

const DEFAULT_ACTIONS_VISIBLE: Record<ChatActionKey, boolean> = {
  remote: false,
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
}

export default function ChatHeader({
  peer,
  hasMessages,
  trustLevel,
  remoteAccess,
  accessLeft,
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
      <header className="chat-header flex h-16 shrink-0 items-center justify-start gap-3 border-b border-separator bg-glass px-5 backdrop-blur-[20px] z-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="chat-back hidden" aria-label={t('chat.backToDevices')} onClick={onBack}>
              <IconBack size={22} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('chat.back')}</TooltipContent>
        </Tooltip>
        <div className="chat-peer flex min-w-0 flex-1 items-center gap-3">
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
            <div className="chat-peer-name truncate text-[16px] font-bold">{peer.name}</div>
            <div className="chat-peer-sub mt-1 text-[12px] text-muted-foreground">
              {isShadowPeer(peer.id)
                ? t('sidebar.shadowHint')
                : peer.online
                  ? t('chat.onlineIp', { address: `${peer.ip}:${peer.port}` })
                  : t('chat.offlineAutoSend')}
            </div>
          </div>
        </div>
        <div className="chat-actions ml-auto flex items-center gap-2">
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
                  className="chat-stop-icon text-destructive!"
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
          <div className="chat-appcenter relative inline-flex" ref={appCenterRef}>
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
              <div className="chat-appcenter-menu absolute right-0 top-[calc(100%_+_10px)] z-40 w-[min(286px,calc(100vw_-_40px))] rounded-[12px] border border-separator bg-card p-3 shadow-overlay">
                <span className="chat-appcenter-title mt-0.5 mb-2 ml-0.5 block text-[12px] font-semibold text-muted-foreground">{t('chat.appCenter')}</span>
                <div className="chat-appcenter-grid grid grid-cols-3 gap-1.5">
                  {trustLevel >= 2 && (
                    <div className="chat-app-tile relative">
                      <button
                        className="chat-app-tile-open flex w-full flex-col items-center gap-2 rounded-[10px] bg-transparent px-1.5! pt-[14px]! pb-3! cursor-pointer"
                        disabled={remoteDisabled}
                        onClick={() => {
                          setAppCenterOpen(false)
                          onOpenRemoteFiles(peer.id)
                        }}
                      >
                        <span className="chat-app-tile-icon flex size-[38px] items-center justify-center rounded-[10px] bg-fill text-foreground">
                          <Monitor size={17} />
                        </span>
                        <span className="chat-app-tile-label whitespace-nowrap text-[11.5px] leading-[15px] text-muted-foreground">{t('chat.remoteFiles')}</span>
                      </button>
                      <button
                        className={`chat-app-badge absolute right-1 top-1.5 inline-flex size-[18px] items-center justify-center rounded-full border! p-0 text-[12px] leading-none opacity-0 cursor-pointer transition-[opacity,background-color] duration-[120ms] ease-spring hover:border-transparent! hover:bg-fill! hover:text-foreground! ${actionsVisible.remote ? 'border-separator! bg-card! text-muted-foreground!' : 'is-off border-transparent! bg-accent-soft! text-primary!'}`}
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
                  <div className="chat-app-tile relative">
                    <button
                      className="chat-app-tile-open flex w-full flex-col items-center gap-2 rounded-[10px] bg-transparent px-1.5! pt-[14px]! pb-3! cursor-pointer"
                      onClick={() => {
                        setAppCenterOpen(false)
                        onToggleSearch()
                      }}
                    >
                      <span className="chat-app-tile-icon flex size-[38px] items-center justify-center rounded-[10px] bg-fill text-foreground">
                        <Search size={17} />
                      </span>
                      <span className="chat-app-tile-label whitespace-nowrap text-[11.5px] leading-[15px] text-muted-foreground">{t('chat.search')}</span>
                    </button>
                    <button
                      className={`chat-app-badge absolute right-1 top-1.5 inline-flex size-[18px] items-center justify-center rounded-full border! p-0 text-[12px] leading-none opacity-0 cursor-pointer transition-[opacity,background-color] duration-[120ms] ease-spring hover:border-transparent! hover:bg-fill! hover:text-foreground! ${actionsVisible.search ? 'border-separator! bg-card! text-muted-foreground!' : 'is-off border-transparent! bg-accent-soft! text-primary!'}`}
                      aria-pressed={actionsVisible.search}
                      aria-label={
                        actionsVisible.search ? t('chat.appCenter.hide') : t('chat.appCenter.show')
                      }
                      onClick={() => toggleActionVisible('search')}
                    >
                      {actionsVisible.search ? '−' : '＋'}
                    </button>
                  </div>
                  <div className="chat-app-tile relative">
                    <button
                      className="chat-app-tile-open flex w-full flex-col items-center gap-2 rounded-[10px] bg-transparent px-1.5! pt-[14px]! pb-3! cursor-pointer"
                      onClick={() => {
                        setAppCenterOpen(false)
                        onOpenPeerFolder(peer.id, peer.name)
                      }}
                    >
                      <span className="chat-app-tile-icon flex size-[38px] items-center justify-center rounded-[10px] bg-fill text-foreground">
                        <FolderOpen size={17} />
                      </span>
                      <span className="chat-app-tile-label whitespace-nowrap text-[11.5px] leading-[15px] text-muted-foreground">{t('remote.openFolder')}</span>
                    </button>
                    <button
                      className={`chat-app-badge absolute right-1 top-1.5 inline-flex size-[18px] items-center justify-center rounded-full border! p-0 text-[12px] leading-none opacity-0 cursor-pointer transition-[opacity,background-color] duration-[120ms] ease-spring hover:border-transparent! hover:bg-fill! hover:text-foreground! ${actionsVisible.folder ? 'border-separator! bg-card! text-muted-foreground!' : 'is-off border-transparent! bg-accent-soft! text-primary!'}`}
                      aria-pressed={actionsVisible.folder}
                      aria-label={
                        actionsVisible.folder ? t('chat.appCenter.hide') : t('chat.appCenter.show')
                      }
                      onClick={() => toggleActionVisible('folder')}
                    >
                      {actionsVisible.folder ? '−' : '＋'}
                    </button>
                  </div>
                  <div className="chat-app-tile relative">
                    <button
                      className="chat-app-tile-open flex w-full flex-col items-center gap-2 rounded-[10px] bg-transparent px-1.5! pt-[14px]! pb-3! cursor-pointer"
                      disabled={!hasMessages}
                      onClick={() => {
                        setAppCenterOpen(false)
                        onRequestClear()
                      }}
                    >
                      <span className="chat-app-tile-icon flex size-[38px] items-center justify-center rounded-[10px] bg-fill text-foreground">
                        <Trash2 size={17} />
                      </span>
                      <span className="chat-app-tile-label whitespace-nowrap text-[11.5px] leading-[15px] text-muted-foreground">{t('chat.clearHistory')}</span>
                    </button>
                    <button
                      className={`chat-app-badge absolute right-1 top-1.5 inline-flex size-[18px] items-center justify-center rounded-full border! p-0 text-[12px] leading-none opacity-0 cursor-pointer transition-[opacity,background-color] duration-[120ms] ease-spring hover:border-transparent! hover:bg-fill! hover:text-foreground! ${actionsVisible.clear ? 'border-separator! bg-card! text-muted-foreground!' : 'is-off border-transparent! bg-accent-soft! text-primary!'}`}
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
        <div className="chat-search-bar flex shrink-0 items-center gap-2 border-b border-separator bg-card px-5 py-2">
          <Search size={15} className="chat-search-icon shrink-0 text-muted-foreground" />
          <input
            autoFocus
            className="chat-search-input h-8 min-w-0 flex-1 rounded-md border border-separator bg-fill px-[10px] text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
            value={searchQuery}
            placeholder={t('chat.searchHistory')}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onCloseSearch()
            }}
          />
          {searchActive && <span className="chat-search-count shrink-0 text-[12px] text-muted-foreground">{t('chat.searchResultCount', { count: searchCount })}</span>}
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
