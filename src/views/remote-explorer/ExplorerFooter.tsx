import { Check, Loader2, Save } from 'lucide-react'
import { TaskDock } from '../../components/TaskDock'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { getLang, useT } from '../../i18n'
import { formatSize } from '../../lib/format'
import type { RemoteDownloadEvent, RemoteUploadProgress } from '../../types'

/** 词条在用户本地库，新增 key 无法即时生效，故内联 */
const uploadDoneText = () => (getLang() === 'zh-CN' ? '已全部上传' : 'All uploaded')

interface ExplorerFooterProps {
  uploadProgress?: RemoteUploadProgress | null
  hasSelection: boolean
  count: number
  totalSize: number
  selectedCount: number
  savingAs: boolean
  zipping: boolean
  remoteTasks: RemoteDownloadEvent[]
  onSaveSelectionAs: () => void
  onPauseDownload: (id: string) => void
  onResumeDownload: (id: string) => void
  onCancelDownload: (id: string) => void
  onDismissDownload: (id: string) => void
}

export default function ExplorerFooter({
  uploadProgress,
  hasSelection,
  count,
  totalSize,
  selectedCount,
  savingAs,
  zipping,
  remoteTasks,
  onSaveSelectionAs,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onDismissDownload,
}: ExplorerFooterProps) {
  const t = useT()
  const uploadAllDone =
    uploadProgress != null &&
    uploadProgress.done &&
    uploadProgress.uploaded === uploadProgress.total
  return (
    <div className="explorer-footer">
      <span className="explorer-count">
        {hasSelection ? t('remote.itemCount', { count }) : t('remote.selectFolderHint')}
        {hasSelection && totalSize > 0
          ? ` · ${t('remote.totalSize', { size: formatSize(totalSize) })}`
          : ''}
        {selectedCount > 0
          ? ` · ${t('remote.selectedCount', { count: selectedCount })}`
          : ''}
      </span>
      <div className="explorer-footer-actions">
        {uploadProgress && (
          <span className={`explorer-footer-upload${uploadAllDone ? ' done' : ''}`}>
            {uploadAllDone ? (
              <>
                <Check size={13} />
                {uploadDoneText()}
              </>
            ) : (
              <>
                {!uploadProgress.done && <Loader2 size={13} className="spin" />}
                {uploadProgress.uploaded}/{uploadProgress.total}
              </>
            )}
          </span>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="explorer-tool"
              aria-label={t('ui.saveAs')}
              disabled={selectedCount === 0 || savingAs || zipping}
              onClick={onSaveSelectionAs}
            >
              {savingAs || zipping ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('ui.saveAs')}</TooltipContent>
        </Tooltip>
        <div className="explorer-queue">
          <TaskDock
            remoteTasks={remoteTasks}
            label={t('task.downloadTasks')}
            placement="up"
            onPause={onPauseDownload}
            onResume={onResumeDownload}
            onCancel={onCancelDownload}
            onDismiss={onDismissDownload}
          />
        </div>
      </div>
    </div>
  )
}
