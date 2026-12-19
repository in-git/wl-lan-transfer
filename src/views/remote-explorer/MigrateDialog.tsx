import { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Folder,
  FolderInput,
  FolderOpen,
  Maximize2,
  Minimize2,
  RotateCw,
} from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { api } from '../../lib/api'
import { formatSize } from '../../lib/format'
import MigrateSourceTree from './MigrateSourceTree'
import MigrateTargetTree from './MigrateTargetTree'
import type { MigrateController } from './useMigrate'

interface MigrateDialogProps {
  migrate: MigrateController
  onToast: (text: string) => void
}

export default function MigrateDialog({
  migrate,
  onToast,
}: MigrateDialogProps) {
  const [maximized, setMaximized] = useState(false)
  const {
    migrateOpen,
    migrateStage,
    migrateRoots,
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
    toggleMigrateFolder,
    toggleExpandMigrateFolder,
    toggleAllMigrateFolders,
    selectMigrateTarget,
    confirmMigrateFolder,
    retryMigrateFailed,
    cancelMigrate,
    closeMigrate,
  } = migrate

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
          <button
            type="button"
            className="migrate-maximize-btn"
            aria-label={maximized ? '还原' : '最大化'}
            title={maximized ? '还原' : '最大化'}
            onClick={() => setMaximized((value) => !value)}
          >
            {maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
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
                  roots={migrateRoots}
                  treeChildren={migrateSourceChildren}
                  expanded={migrateSourceExpanded}
                  loading={migrateSourceLoading}
                  selected={migrateSelected}
                  error={migrateSourceError}
                  onToggle={toggleMigrateFolder}
                  onExpand={toggleExpandMigrateFolder}
                  onToggleAll={toggleAllMigrateFolders}
                />
                <div className="migrate-arrow" aria-hidden="true">
                  <svg width="28" height="24" viewBox="0 0 28 24" fill="none">
                    <path
                      d="M3 12h20"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeDasharray="3 4"
                    />
                    <path
                      d="M17 6l6 6-6 6"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
                <MigrateTargetTree
                  selectedPath={migrateTarget}
                  onSelect={selectMigrateTarget}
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
