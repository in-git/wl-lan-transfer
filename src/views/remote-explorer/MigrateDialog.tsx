import { useEffect, useState } from 'react'
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  Folder,
  FolderInput,
  FolderOpen,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCw,
  Smartphone,
} from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { api } from '../../lib/api'
import { formatSize } from '../../lib/format'
import MigrateSourceTree from './MigrateSourceTree'
import MigrateTargetTree from './MigrateTargetTree'
import type { MigrateController } from './useMigrate'

interface MigrateDialogProps {
  migrate: MigrateController
  peerName: string
  peerPlatform?: string
  onToast: (text: string) => void
}

export default function MigrateDialog({
  migrate,
  peerName,
  peerPlatform,
  onToast,
}: MigrateDialogProps) {
  const [maximized, setMaximized] = useState(false)
  const {
    migrateOpen,
    migrateStage,
    migrateDirection,
    migrateRoots,
    migrateSourceRootsLoading,
    migrateRemoteRoots,
    listRemoteFolders,
    migrateSourceChildren,
    migrateSourceExpanded,
    migrateSourceLoading,
    migrateSourceError,
    migrateSelected,
    migrateTarget,
    migrateProgress,
    migrateResult,
    migrateCancelling,
    failedGroups,
    migratePercent,
    handleMigrateOpenChange,
    toggleMigrateDirection,
    toggleMigrateFolder,
    toggleExpandMigrateFolder,
    toggleAllMigrateFolders,
    selectMigrateTarget,
    confirmMigrateFolder,
    retryMigrateFailed,
    cancelMigrate,
    closeMigrate,
  } = migrate
  const isUpload = migrateDirection === 'upload'
  const peerIsAndroid = (peerPlatform ?? '').toLowerCase().includes('android')
  const peerDeviceName = peerName || '对方设备'
  const peerDeviceIcon = peerIsAndroid ? <Smartphone size={14} /> : <Monitor size={14} />
  const sourceName = isUpload ? '本机' : peerDeviceName
  const sourceIcon = isUpload ? <Monitor size={14} /> : peerDeviceIcon
  const targetName = isUpload ? peerDeviceName : '本机目录'
  const targetIcon = isUpload ? peerDeviceIcon : undefined

  useEffect(() => {
    if (!migrateOpen) setMaximized(false)
  }, [migrateOpen])

  return (
    <Dialog open={migrateOpen} onOpenChange={handleMigrateOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        tabIndex={-1}
        hideClose={migrateStage === 'migrating'}
        className={`migrate-dialog${migrateStage === 'confirm' ? ' migrate-dialog-wide' : ''}${
          maximized ? ' migrate-dialog-maximized' : ''
        }`}
        closeActions={
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="migrate-maximize-btn"
                aria-label={maximized ? '还原' : '最大化'}
                onClick={() => setMaximized((value) => !value)}
              >
                {maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{maximized ? '还原' : '最大化'}</TooltipContent>
          </Tooltip>
        }
      >
        {migrateStage === 'confirm' && (
          <>
            <header className="migrate-head">
              <div className="migrate-title">
                <span className="migrate-badge blue">
                  <FolderInput size={20} />
                </span>
                <DialogTitle className="migrate-title-text">一键迁移</DialogTitle>
              </div>
            </header>
            <div className="migrate-body">
              <div className="migrate-split">
                <MigrateSourceTree
                  key={`source-${migrateDirection}`}
                  title={sourceName}
                  icon={sourceIcon}
                  roots={migrateRoots}
                  rootsLoading={migrateSourceRootsLoading}
                  treeChildren={migrateSourceChildren}
                  expanded={migrateSourceExpanded}
                  loading={migrateSourceLoading}
                  selected={migrateSelected}
                  error={migrateSourceError}
                  onToggle={toggleMigrateFolder}
                  onExpand={toggleExpandMigrateFolder}
                  onToggleAll={toggleAllMigrateFolders}
                />
                <div className="migrate-arrow">
                  <svg
                    className="migrate-flow-svg"
                    width="32"
                    height="22"
                    viewBox="0 0 32 22"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      className="migrate-flow-rail"
                      d="M2 11h25"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                    <path
                      className="migrate-flow-arrow"
                      d="M21 5l6 6-6 6"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="migrate-swap-btn"
                        aria-label="转换方向"
                        onClick={toggleMigrateDirection}
                      >
                        <ArrowLeftRight size={15} />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>转换方向</TooltipContent>
                  </Tooltip>
                </div>
                <MigrateTargetTree
                  key={`target-${migrateDirection}`}
                  title={targetName}
                  icon={targetIcon}
                  rootIcon={isUpload ? 'folder' : 'drive'}
                  selectedPath={migrateTarget}
                  onSelect={selectMigrateTarget}
                  fetchRoots={
                    isUpload
                      ? () => Promise.resolve(migrateRemoteRoots)
                      : () => api.listLocalFolders(null)
                  }
                  fetchChildren={
                    isUpload
                      ? listRemoteFolders
                      : (path) => api.listLocalFolders(path)
                  }
                />
              </div>
            </div>
            <footer className="migrate-foot">
              <Button
                variant="outline"
                className="migrate-btn"
                onClick={closeMigrate}
              >
                取消
              </Button>
              <Button
                variant="default"
                className="migrate-btn migrate-btn-primary"
                disabled={migrateSelected.size === 0 || !migrateTarget}
                onClick={() => void confirmMigrateFolder()}
              >
                确定
              </Button>
            </footer>
          </>
        )}

        {migrateStage === 'migrating' && (
          <>
            <header className="migrate-head">
              <div className="migrate-title">
                <span className="migrate-badge blue">
                  <FolderInput size={20} />
                </span>
                <DialogTitle className="migrate-title-text">正在迁移</DialogTitle>
              </div>
            </header>
            <div className="migrate-body">
              <div className="migrate-progress">
                <div className="migrate-progress-top">
                  <span className="migrate-progress-label">
                    第{' '}
                    <b>
                      {migrateProgress.done} / {migrateProgress.total}
                    </b>{' '}
                    个文件
                  </span>
                  <span className="migrate-progress-pct">{migratePercent}%</span>
                </div>
                <div className="migrate-bar">
                  <span style={{ width: `${migratePercent}%` }} />
                </div>
                <div className="migrate-progress-bottom">
                  <span className="migrate-progress-folder">
                    <span className="migrate-folder-ic">
                      <Folder size={11} />
                    </span>
                    {migrateProgress.folder}
                  </span>
                  <span className="migrate-progress-bytes">
                    {formatSize(migrateProgress.bytesDone)} /{' '}
                    {formatSize(migrateProgress.bytesTotal)}
                  </span>
                </div>
              </div>
            </div>
            <footer className="migrate-foot">
              <Button
                variant="outline"
                className="migrate-btn"
                disabled={migrateCancelling}
                onClick={cancelMigrate}
              >
                {migrateCancelling ? '正在取消…' : '取消迁移'}
              </Button>
            </footer>
          </>
        )}

        {migrateStage === 'done' && migrateResult && (
          <>
            <header className="migrate-head">
              <div className="migrate-title">
                <span className={`migrate-badge ${failedGroups.length > 0 ? 'orange' : 'green'}`}>
                  {failedGroups.length > 0 ? <AlertCircle size={20} /> : <CheckCircle2 size={20} />}
                </span>
                <DialogTitle className="migrate-title-text">迁移完成</DialogTitle>
              </div>
            </header>
            <div className="migrate-body">
              <div className="migrate-summary">
                <span className="migrate-stat ok">
                  <CheckCircle2 size={13} />
                  已迁移 {migrateResult.migrated} 个
                </span>
                {migrateResult.failed.length > 0 && (
                  <>
                    <i className="migrate-dot" />
                    <span className="migrate-stat bad">
                      <AlertCircle size={13} />
                      失败 {migrateResult.failed.length} 个
                    </span>
                  </>
                )}
                <i className="migrate-dot" />
                <span>用时 {Math.max(1, Math.round(migrateResult.elapsedMs / 1000))} 秒</span>
              </div>
              {failedGroups.length > 0 && (
                <div className="migrate-failed">
                  <div className="migrate-failed-head">
                    <span>未完成</span>
                    <span>{failedGroups.length}</span>
                  </div>
                  {failedGroups.map((group) => (
                    <div className="migrate-failed-row" key={group.key}>
                      <span className="migrate-folder-ic">
                        <Folder size={13} />
                      </span>
                      <span className="migrate-folder-name">{group.name}</span>
                      <span className="migrate-folder-size">{formatSize(group.size)}</span>
                      <Button
                        variant="outline"
                        size="sm"
                        className="migrate-retry-btn"
                        onClick={() => retryMigrateFailed(group.key)}
                      >
                        <RotateCw size={12} />
                        重试
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <footer className="migrate-foot">
              {!isUpload && (
                <Button
                  variant="outline"
                  className="migrate-btn"
                  onClick={() =>
                    void api.openPath(migrateTarget).catch((err) => onToast(String(err)))
                  }
                >
                  <FolderOpen size={14} />
                  打开文件夹
                </Button>
              )}
              <Button
                variant="default"
                className="migrate-btn migrate-btn-primary"
                onClick={closeMigrate}
              >
                完成
              </Button>
            </footer>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
