import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Download,
  LayoutGrid,
  List,
  Loader2,
  QrCode,
  RefreshCw,
} from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { Checkbox } from '../../components/ui/checkbox'
import { useT } from '../../i18n'
import type { Crumb } from './helpers'

interface ExplorerToolbarProps {
  crumbs: Crumb[]
  canBack: boolean
  canForward: boolean
  hasSelection: boolean
  loading: boolean
  viewMode: 'list' | 'grid'
  zipping: boolean
  allSelected: boolean
  entriesCount: number
  selectedCount: number
  singleFileSelected: boolean
  onBack: () => void
  onForward: () => void
  onRefresh: () => void
  onGoTo: (index: number) => void
  onChangeView: (mode: 'list' | 'grid') => void
  onDownloadSelection: () => void
  onCopySelection: () => void
  onShareSelectionQr: () => void
  onToggleSelectAll: () => void
}

export default function ExplorerToolbar({
  crumbs,
  canBack,
  canForward,
  hasSelection,
  loading,
  viewMode,
  zipping,
  allSelected,
  entriesCount,
  selectedCount,
  singleFileSelected,
  onBack,
  onForward,
  onRefresh,
  onGoTo,
  onChangeView,
  onDownloadSelection,
  onCopySelection,
  onShareSelectionQr,
  onToggleSelectAll,
}: ExplorerToolbarProps) {
  const t = useT()

  return (
    <div className="explorer-toolbar">
      <div className="explorer-nav">
        <button
          type="button"
          className="explorer-tool"
          aria-label={t('remote.back')}
          title={t('remote.back')}
          disabled={!canBack}
          onClick={onBack}
        >
          <ArrowLeft size={15} />
        </button>
        <button
          type="button"
          className="explorer-tool"
          aria-label={t('remote.forward')}
          title={t('remote.forward')}
          disabled={!canForward}
          onClick={onForward}
        >
          <ArrowRight size={15} />
        </button>
      </div>
      <div className="explorer-address">
        {crumbs.map((crumb, index) => (
          <button
            key={`${crumb.path}-${index}`}
            type="button"
            className={index === crumbs.length - 1 ? 'current' : ''}
            onClick={() => onGoTo(index)}
          >
            {crumb.name}
          </button>
        ))}
      </div>
      <div className="explorer-selection-tools">
        {selectedCount > 0 && (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="explorer-tool"
                  aria-label={t('remote.downloadSelected')}
                  disabled={zipping}
                  onClick={onDownloadSelection}
                >
                  {zipping ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Download size={14} />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('remote.downloadSelected')}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="explorer-tool"
                  aria-label="复制到剪贴板"
                  title="复制到剪贴板"
                  onClick={onCopySelection}
                >
                  <Copy size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent>复制到剪贴板</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="explorer-tool"
                  aria-label={t('remote.shareQr')}
                  disabled={!singleFileSelected}
                  onClick={onShareSelectionQr}
                >
                  <QrCode size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('remote.shareQr')}</TooltipContent>
            </Tooltip>
          </>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="explorer-tool"
              aria-label={t('remote.refresh')}
              title={t('remote.refresh')}
              disabled={!hasSelection}
              onClick={onRefresh}
            >
              <RefreshCw size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('remote.refresh')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Checkbox
              className="explorer-select-all"
              aria-label={allSelected ? t('remote.deselectAll') : t('remote.selectAll')}
              title={allSelected ? t('remote.deselectAll') : t('remote.selectAll')}
              checked={allSelected}
              indeterminate={selectedCount > 0 && !allSelected}
              disabled={!hasSelection || entriesCount === 0}
              onCheckedChange={() => onToggleSelectAll()}
            />
          </TooltipTrigger>
          <TooltipContent>
            {allSelected ? t('remote.deselectAll') : t('remote.selectAll')}
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="explorer-view-toggle" role="group" aria-label={t('remote.viewMode')}>
        <button
          type="button"
          className={viewMode === 'list' ? 'active' : ''}
          title={t('remote.list')}
          aria-label={t('remote.listView')}
          onClick={() => onChangeView('list')}
        >
          <List size={14} />
        </button>
        <button
          type="button"
          className={viewMode === 'grid' ? 'active' : ''}
          title={t('remote.grid')}
          aria-label={t('remote.gridView')}
          onClick={() => onChangeView('grid')}
        >
          <LayoutGrid size={14} />
        </button>
      </div>
      {loading && <Loader2 size={15} className="spin" />}
    </div>
  )
}
