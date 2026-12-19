import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, CircleStop, FolderInput, FolderSync, Loader2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { ShareFilesAnimation } from '../../components/animations'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import RemoteExplorer, { type MigrateControl } from '../remote-explorer'
import type {
  Peer,
  RemoteAccessSessionState,
  RemoteDownloadEvent,
  RemoteEntry,
  RemoteListing,
  RemoteSelectionItem,
  RemoteUploadProgress,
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
  onListRemoteAccess: (peerId: string, path: string, enter?: boolean) => Promise<RemoteListing>
  onPreviewUrl: (peerId: string, path: string) => Promise<string>
  onDownloadRemoteFile: (
    peerId: string,
    path: string,
    name?: string,
    open?: boolean,
  ) => Promise<string | null>
  onOpenRemote: (peerId: string, entry: RemoteEntry) => Promise<string | null>
  onStartRemoteDownload: (peerId: string, path: string, name?: string) => Promise<string | null>
  onStartSelectionDownload: (peerId: string, items: RemoteSelectionItem[]) => Promise<number>
  onZipDownload: (peerId: string, items: RemoteSelectionItem[]) => Promise<string | null>
  onPrepareDrag: (peerId: string, items: RemoteSelectionItem[]) => Promise<string[] | null>
  onOpenFile: (path: string) => void
  onNativeDrag: (paths: string[]) => void
  onToast: (text: string) => void
  onSaveAs: (path: string, fileName?: string) => Promise<void>
  dropActive?: boolean
  remoteUpload?: { peerId: string; path: string; seq: number } | null
  remoteUploadProgress?: RemoteUploadProgress | null
  remoteTasks: RemoteDownloadEvent[]
  onPauseDownload: (id: string) => void
  onResumeDownload: (id: string) => void
  onCancelDownload: (id: string) => void
  onDismissDownload: (id: string) => void
  onBack: () => void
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
  onStartSelectionDownload,
  onZipDownload,
  onPrepareDrag,
  onOpenFile,
  onOpenRemote,
  onNativeDrag,
  onToast,
  onSaveAs,
  dropActive,
  remoteUpload,
  remoteUploadProgress,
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
          platform:
            onlinePeer?.platform ?? (/^\d{6,12}$/.test(selectedPeerId ?? '') ? 'android' : 'windows'),
        }
      : null
  const session = selected ? remoteAccess[selected.id] ?? null : null
  const pendingDeadline = session?.status === 'pending' ? session.deadline ?? 0 : 0
  const [countdown, setCountdown] = useState(0)
  const [migrateControl, setMigrateControl] = useState<MigrateControl | null>(null)
  const [currentPath, setCurrentPath] = useState('')
  const handleMigrateControl = useCallback((control: MigrateControl | null) => {
    setMigrateControl(control)
  }, [])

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

  // 首次进入远程文件页时初始化接收目录下的 tmp 与 screenshots 子目录
  useEffect(() => {
    api.ensureReceiveWorkspace().catch(() => {})
  }, [])

  return (
    <div
      className={`remote-module${dropActive ? ' drop-target' : ''}`}
      data-remote-drop-peer-id={selected?.id ?? undefined}
      data-remote-drop-path={currentPath}
    >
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
        </div>
        <div className="remote-module-head-actions">
          {selected && session?.status === 'granted' && migrateControl && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="remote-module-action"
                  aria-label={t('ui.migrateAll')}
                  disabled={migrateControl.disabled || migrateControl.migrating}
                  onClick={migrateControl.trigger}
                >
                  {migrateControl.migrating ? (
                    <Loader2 size={16} className="spin" />
                  ) : (
                    <FolderInput size={16} />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('ui.migrateAll')}</TooltipContent>
            </Tooltip>
          )}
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
            peerName={selected.name}
            peerPlatform={selected.platform}
            roots={session.roots}
            onList={onListRemoteAccess}
            onCurrentPathChange={setCurrentPath}
            uploadSignal={remoteUpload}
            remoteUploadProgress={
              remoteUploadProgress?.peerId === selected?.id ? remoteUploadProgress : null
            }
            onPreviewUrl={onPreviewUrl}
            onDownload={onDownloadRemoteFile}
            onStartDownload={onStartRemoteDownload}
            onStartSelectionDownload={onStartSelectionDownload}
            onZipDownload={onZipDownload}
            onPrepareDrag={onPrepareDrag}
            onOpenFile={onOpenFile}
            onOpenRemote={onOpenRemote}
            onNativeDrag={onNativeDrag}
            onToast={onToast}
            onSaveAs={onSaveAs}
            remoteTasks={remoteTasks}
            onPauseDownload={onPauseDownload}
            onResumeDownload={onResumeDownload}
            onCancelDownload={onCancelDownload}
            onDismissDownload={onDismissDownload}
            onMigrateControl={handleMigrateControl}
          />
        )}

        {selected && session?.status === 'pending' && (
          <div className="remote-connect">
            <ShareFilesAnimation />
            <p className="remote-connect-countdown">
              {t('format.seconds', { n: countdown })}
            </p>
            <Button
              variant="destructive"
              className="settings-footer-btn"
              onClick={() => onStopRemoteAccess(selected.id)}
            >
              {t('remote.cancelRequest')}
            </Button>
          </div>
        )}

        {selected && !session && (
          <div className="remote-connect">
            <ShareFilesAnimation />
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
