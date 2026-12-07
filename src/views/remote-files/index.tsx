import { ArrowLeft, FolderSearch, Loader2 } from 'lucide-react'
import { Button } from '../../components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { RemoteExplorer } from '../../components/RemoteExplorer'
import type {
  Peer,
  RemoteAccessSessionState,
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
  onStopRemoteAccess: (peerId: string) => void
  onListRemoteAccess: (peerId: string, path: string) => Promise<RemoteListing>
  onPreviewUrl: (peerId: string, path: string) => Promise<string>
  onDownloadRemoteFile: (peerId: string, path: string, name?: string) => Promise<string | null>
  onStartRemoteDownload: (peerId: string, path: string, name?: string) => Promise<string | null>
  onZipDownload: (peerId: string, items: RemoteSelectionItem[]) => Promise<string | null>
  onOpenFile: (path: string) => void
  onNativeDrag: (path: string) => void
  onBack: () => void
}

/** 独立的远程文件访问模块 */
export default function RemoteFilesView({
  peers,
  trustedPeers,
  selectedPeerId,
  remoteAccess,
  onStartRemoteAccess,
  onStopRemoteAccess,
  onListRemoteAccess,
  onPreviewUrl,
  onDownloadRemoteFile,
  onStartRemoteDownload,
  onZipDownload,
  onOpenFile,
  onNativeDrag,
  onBack,
}: RemoteFilesViewProps) {
  const onlinePeer = peers.find((peer) => peer.id === selectedPeerId)
  const trusted = trustedPeers.find((peer) => peer.id === selectedPeerId)
  const selected =
    selectedPeerId && (onlinePeer || trusted)
      ? {
          id: selectedPeerId,
          name: onlinePeer?.nickname || trusted?.nickname || '远程设备',
          online: Boolean(onlinePeer),
        }
      : null
  const session = selected ? remoteAccess[selected.id] ?? null : null

  return (
    <div className="remote-module">
      <header className="remote-module-head">
        <div className="remote-module-title">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="remote-module-back"
                aria-label="返回聊天"
                onClick={onBack}
              >
                <ArrowLeft size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent>返回聊天</TooltipContent>
          </Tooltip>
          <h1>{selected ? selected.name : '远程文件'}</h1>
        </div>
        <span className="remote-module-badge">
          <FolderSearch size={15} />
          远程文件
        </span>
      </header>

      <div className="remote-module-body">
        {!selected && <div className="remote-empty">没有可访问的设备</div>}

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
            onOpenFile={onOpenFile}
            onNativeDrag={onNativeDrag}
            onStop={() => onStopRemoteAccess(selected.id)}
          />
        )}

        {selected && session?.status === 'pending' && (
          <div className="remote-connect">
            <Loader2 size={24} className="spin" />
            <h3>等待「{selected.name}」确认</h3>
            <p>对方需要选择允许访问的文件夹，确认后即可浏览。</p>
            <Button
              variant="outline"
              className="settings-footer-btn"
              onClick={() => onStopRemoteAccess(selected.id)}
            >
              取消申请
            </Button>
          </div>
        )}

        {selected && !session && (
          <div className="remote-connect">
            <FolderSearch size={30} />
            <h3>访问「{selected.name}」的文件</h3>
            <p>连接后只能查看和下载对方授权的文件夹，结束会话立即失效。</p>
            <Button
              variant="default"
              className="settings-footer-btn"
              disabled={!selected.online}
              onClick={() => onStartRemoteAccess(selected.id)}
            >
              申请访问
            </Button>
            {!selected.online && <span className="remote-connect-hint">对方当前离线</span>}
          </div>
        )}
      </div>
    </div>
  )
}
