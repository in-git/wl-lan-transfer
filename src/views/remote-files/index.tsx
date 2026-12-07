import { useEffect, useState } from 'react'
import { ArrowLeft, CircleStop, FolderSync, Loader2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { useT } from '../../i18n'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import RemoteExplorer from '../remote-explorer'
import type {
  Peer,
  RemoteAccessSessionState,
  RemoteDownloadEvent,
  RemoteListing,
  RemoteSelectionItem,
  TrustedPeer,
} from '../../types'

interface RemoteFilesViewProps {
  peers: Peer[]
  trustedPeers: TrustedPeer[]
  selectedPeerId: string | null
  remoteAccess: Record<string, RemoteAccessSessionState>
  onStartRemoteAccess: (peerId: string) => void
  onRequestReselect: (peerId: string) => void
  onStopRemoteAccess: (peerId: string) => void
  onListRemoteAccess: (peerId: string, path: string) => Promise<RemoteListing>
  onPreviewUrl: (peerId: string, path: string) => Promise<string>
  onDownloadRemoteFile: (peerId: string, path: string, name?: string) => Promise<string | null>
  onStartRemoteDownload: (peerId: string, path: string, name?: string) => Promise<string | null>
  onZipDownload: (peerId: string, items: RemoteSelectionItem[]) => Promise<string | null>
  onPrepareDrag: (peerId: string, items: RemoteSelectionItem[]) => Promise<string[] | null>
  onOpenFile: (path: string) => void
  onNativeDrag: (paths: string[]) => void
  remoteTasks: RemoteDownloadEvent[]
  onPauseDownload: (id: string) => void
  onResumeDownload: (id: string) => void
  onCancelDownload: (id: string) => void
  onDismissDownload: (id: string) => void
  onBack: () => void
}

/** 共享文件动画：文件卡片在两台设备之间往返传输 */
function ShareFilesArt() {
  const t = useT()
  return (
    <svg
      className="share-files-art"
      viewBox="0 0 160 96"
      fill="none"
      role="img"
      aria-label={t('remote.shareFilesAria')}
    >
      <defs>
        <linearGradient id="share-files-folder" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0.2" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      <path
        className="share-files-path"
        d="M54 55C69 25 91 25 106 55"
        stroke="var(--separator)"
        strokeWidth="1.5"
        strokeDasharray="4 6"
        strokeLinecap="round"
      />

      <g className="share-files-folder">
        <rect
          x="12"
          y="42"
          width="40"
          height="30"
          rx="9"
          fill="url(#share-files-folder)"
          stroke="var(--accent)"
          strokeOpacity="0.32"
        />
        <circle cx="32" cy="57" r="3" fill="var(--accent)" fillOpacity="0.5" />
      </g>

      <g className="share-files-folder right">
        <rect
          x="108"
          y="42"
          width="40"
          height="30"
          rx="9"
          fill="url(#share-files-folder)"
          stroke="var(--accent)"
          strokeOpacity="0.32"
        />
        <circle cx="128" cy="57" r="3" fill="var(--accent)" fillOpacity="0.5" />
      </g>

      <g className="share-files-card">
        <rect
          x="24"
          y="49"
          width="16"
          height="20"
          rx="4"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.48"
        />
        <path
          d="M29 55h6M29 59h6M29 63h4"
          stroke="var(--accent)"
          strokeOpacity="0.48"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
      <g className="share-files-card delayed">
        <rect
          x="24"
          y="49"
          width="16"
          height="20"
          rx="4"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.48"
        />
        <path
          d="M29 55h6M29 59h6M29 63h4"
          stroke="var(--accent)"
          strokeOpacity="0.48"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  )
}

/** 独立的远程文件访问模块 */
export default function RemoteFilesView({
  peers,
  trustedPeers,
  selectedPeerId,
  remoteAccess,
  onStartRemoteAccess,
  onRequestReselect,
  onStopRemoteAccess,
  onListRemoteAccess,
  onPreviewUrl,
  onDownloadRemoteFile,
  onStartRemoteDownload,
  onZipDownload,
  onPrepareDrag,
  onOpenFile,
  onNativeDrag,
  remoteTasks,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onDismissDownload,
  onBack,
}: RemoteFilesViewProps) {
  const t = useT()
  const onlinePeer = peers.find((peer) => peer.id === selectedPeerId)
  const trusted = trustedPeers.find((peer) => peer.id === selectedPeerId)
  const selected =
    selectedPeerId && (onlinePeer || trusted)
      ? {
          id: selectedPeerId,
          name: onlinePeer?.nickname || trusted?.nickname || t('app.peerDevice'),
          online: Boolean(onlinePeer),
        }
      : null
  const session = selected ? remoteAccess[selected.id] ?? null : null
  const pendingDeadline = session?.status === 'pending' ? session.deadline ?? 0 : 0
  const [countdown, setCountdown] = useState(0)

  useEffect(() => {
    if (!pendingDeadline) {
      setCountdown(0)
      return
    }
    const tick = () =>
      setCountdown(Math.max(0, Math.ceil((pendingDeadline - Date.now()) / 1000)))
    tick()
    const timer = window.setInterval(tick, 500)
    return () => window.clearInterval(timer)
  }, [pendingDeadline])

  return (
    <div className="remote-module">
      <header className="remote-module-head">
        <div className="remote-module-title">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="remote-module-back"
                aria-label={t('remote.backToChat')}
                onClick={onBack}
              >
                <ArrowLeft size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('remote.backToChat')}</TooltipContent>
          </Tooltip>
          <div className="remote-module-heading">
            <h1>{selected ? selected.name : t('remote.title')}</h1>
            {selected && session?.status === 'granted' && (
              <p>
                {t('remote.readOnly')} ·{' '}
                {t('shared.sharingFolders', { n: session.roots.length })}
              </p>
            )}
          </div>
        </div>
        <div className="remote-module-head-actions">
          {selected && session?.status === 'granted' && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="remote-module-action"
                  aria-label={t('remote.reselectFolders')}
                  onClick={() => onRequestReselect(selected.id)}
                >
                  <FolderSync size={16} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('remote.reselectFolders')}</TooltipContent>
            </Tooltip>
          )}
          {selected && session && (session.status === 'granted' || session.status === 'pending') && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="remote-module-stop"
                  aria-label={
                    session.status === 'pending'
                      ? t('remote.cancelRequest')
                      : t('remote.disconnect')
                  }
                  onClick={() => onStopRemoteAccess(selected.id)}
                >
                  <CircleStop size={16} />
                </button>
              </TooltipTrigger>
              <TooltipContent>
                {session.status === 'pending'
                  ? t('remote.cancelAccessRequest')
                  : t('remote.disconnectRemote')}
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      </header>

      <div className="remote-module-body">
        {!selected && <div className="remote-empty">{t('remote.noDevices')}</div>}

        {selected && session?.status === 'granted' && (
          <RemoteExplorer
            key={selected.id}
            peerId={selected.id}
            roots={session.roots}
            onList={onListRemoteAccess}
            onPreviewUrl={onPreviewUrl}
            onDownload={onDownloadRemoteFile}
            onStartDownload={onStartRemoteDownload}
            onZipDownload={onZipDownload}
            onPrepareDrag={onPrepareDrag}
            onOpenFile={onOpenFile}
            onNativeDrag={onNativeDrag}
            remoteTasks={remoteTasks}
            onPauseDownload={onPauseDownload}
            onResumeDownload={onResumeDownload}
            onCancelDownload={onCancelDownload}
            onDismissDownload={onDismissDownload}
          />
        )}

        {selected && session?.status === 'pending' && (
          <div className="remote-connect">
            <Loader2 size={24} className="spin" />
            <h3>{t('remote.waitingConfirm', { name: selected.name })}</h3>
            <p>{t('remote.waitingDesc')}</p>
            <p className="remote-connect-countdown">
              {t('format.seconds', { n: countdown })}
            </p>
            <Button
              variant="outline"
              className="settings-footer-btn"
              onClick={() => onStopRemoteAccess(selected.id)}
            >
              {t('remote.cancelRequest')}
            </Button>
          </div>
        )}

        {selected && !session && (
          <div className="remote-connect">
            <ShareFilesArt />
            <h3>{t('remote.accessTitle', { name: selected.name })}</h3>
            <p>{t('remote.readOnly')}</p>
            <Button
              variant="default"
              className="settings-footer-btn"
              disabled={!selected.online}
              onClick={() => onStartRemoteAccess(selected.id)}
            >
              {t('remote.requestAccess')}
            </Button>
            {!selected.online && (
              <span className="remote-connect-hint">{t('remote.offline')}</span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
