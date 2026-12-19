import { LayoutGrid, Loader2, Save } from 'lucide-react'
import { TaskDock } from '../../components/TaskDock'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { useT } from '../../i18n'
import { formatSize } from '../../lib/format'
import type { RemoteDownloadEvent } from '../../types'

interface ExplorerFooterProps {
  hasSelection: boolean
  count: number
  totalSize: number
  selectedCount: number
  savingAs: boolean
  zipping: boolean
  viewMode: 'list' | 'grid'
  gridColumns: number
  remoteTasks: RemoteDownloadEvent[]
  onSaveSelectionAs: () => void
  onGridColumnsChange: (columns: number) => void
  onPauseDownload: (id: string) => void
  onResumeDownload: (id: string) => void
  onCancelDownload: (id: string) => void
  onDismissDownload: (id: string) => void
}

export default function ExplorerFooter({
  hasSelection,
  count,
  totalSize,
  selectedCount,
  savingAs,
  zipping,
  viewMode,
  gridColumns,
  remoteTasks,
  onSaveSelectionAs,
  onGridColumnsChange,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onDismissDownload,
}: ExplorerFooterProps) {
  const t = useT()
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
        {viewMode === 'grid' && (
          <label className="explorer-columns" title={t('remote.fileColumns')}>
            <LayoutGrid size={13} />
            <input
              type="range"
              min={2}
              max={8}
              step={1}
              value={gridColumns}
              aria-label={t('remote.fileColumns')}
              onChange={(event) => onGridColumnsChange(Number(event.target.value))}
            />
            <span>{gridColumns}</span>
          </label>
        )}
      </div>
    </div>
  )
}
