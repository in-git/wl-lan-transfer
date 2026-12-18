import {
  AlertCircle,
  Check,
  CheckCircle2,
  Folder,
  FolderInput,
  FolderOpen,
  Minus,
  Monitor,
  RotateCw,
} from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { formatSize } from '../../lib/format'
import type { MigrateController } from './useMigrate'

interface MigrateDialogProps {
  migrate: MigrateController
  peerName: string
  currentDirName?: string
  onToast: (text: string) => void
}

export default function MigrateDialog({
  migrate,
  peerName,
  currentDirName,
  onToast,
}: MigrateDialogProps) {
  const t = useT()
  const {
    migrateOpen,
    migrateStage,
    migrateGroups,
    migrateSelected,
    migrateTarget,
    migrateProgress,
    migrateResult,
    migrateCancelling,
    migrateSelectedSize,
    failedGroups,
    migratePercent,
    handleMigrateOpenChange,
    toggleMigrateGroup,
    toggleAllMigrateGroups,
    pickMigrateTarget,
    confirmMigrateFolder,
    retryMigrateFailed,
    cancelMigrate,
    closeMigrate,
  } = migrate

  return (
    <Dialog open={migrateOpen} onOpenChange={handleMigrateOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        tabIndex={-1}
        hideClose={migrateStage === 'migrating'}
        className="migrate-dialog"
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
              <div className="migrate-group">
                <div className="migrate-row">
                  <span className="migrate-label">来源</span>
                  <div className="migrate-value">
                    <Monitor size={16} />
                    <span className="migrate-main">{peerName}</span>
                    <span className="migrate-slash">/</span>
                    <span className="migrate-sub">{currentDirName}</span>
                  </div>
                </div>
                <div className="migrate-row">
                  <span className="migrate-label migrate-label-wide">选择目录</span>
                  <input
                    className="migrate-target-input"
                    value={migrateTarget}
                    placeholder="未选择"
                    aria-label="输出目标文件夹"
                    readOnly
                  />
                  <Button
                    variant="outline"
                    className="migrate-target-btn"
                    onClick={() => void pickMigrateTarget()}
                  >
                    <FolderOpen size={13} />
                    选择
                  </Button>
                </div>
              </div>
              <div className="migrate-summary">
                <span>
                  已选 {migrateSelected.size} / {migrateGroups.length} 个文件夹
                </span>
                <i className="migrate-dot" />
                <span>{formatSize(migrateSelectedSize)}</span>
              </div>
              <div className="migrate-folders">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={
                    migrateSelected.size === 0
                      ? false
                      : migrateSelected.size === migrateGroups.length
                        ? true
                        : 'mixed'
                  }
                  className="migrate-folders-head"
                  onClick={toggleAllMigrateGroups}
                >
                  <span
                    className={`migrate-check${
                      migrateSelected.size === migrateGroups.length
                        ? ' is-checked'
                        : migrateSelected.size > 0
                          ? ' is-mixed'
                          : ''
                    }`}
                  >
                    {migrateSelected.size === migrateGroups.length ? (
                      <Check size={12} strokeWidth={3} />
                    ) : migrateSelected.size > 0 ? (
                      <Minus size={12} strokeWidth={3} />
                    ) : null}
                  </span>
                  <span>全选</span>
                  <span className="migrate-folders-count">已选 {migrateSelected.size} 项</span>
                </button>
                <ul>
                  {migrateGroups.map((group) => {
                    const checked = migrateSelected.has(group.key)
                    return (
                      <li key={group.key}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          className="migrate-folder-row"
                          onClick={() => toggleMigrateGroup(group.key)}
                        >
                          <span className={`migrate-check${checked ? ' is-checked' : ''}`}>
                            {checked && <Check size={12} strokeWidth={3} />}
                          </span>
                          <span className="migrate-folder-ic">
                            <Folder size={13} />
                          </span>
                          <span className="migrate-folder-name">{group.name}</span>
                          <span className="migrate-folder-size">
                            {group.childCount !== undefined && group.childCount >= 0
                              ? t('remote.itemCount', { count: group.childCount })
                              : formatSize(group.size)}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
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
              <div className="migrate-group">
                <div className="migrate-row">
                  <span className="migrate-label">保存到</span>
                  <div className="migrate-value">
                    <Folder size={16} className="migrate-folder-accent" />
                    <span className="migrate-main">{migrateTarget}</span>
                  </div>
                </div>
              </div>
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
              <div className="migrate-group">
                <div className="migrate-row">
                  <span className="migrate-label">保存到</span>
                  <div className="migrate-value">
                    <Folder size={16} className="migrate-folder-accent" />
                    <span className="migrate-main">{migrateTarget}</span>
                  </div>
                </div>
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
