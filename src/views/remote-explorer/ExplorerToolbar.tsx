import {
  ArrowLeft,
  ArrowRight,
  Download,
  LayoutGrid,
  List,
  ListChecks,
  Loader2,
  QrCode,
  RefreshCw,
} from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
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
  onShareSelectionQr,
  onToggleSelectAll,
}: ExplorerToolbarProps) {
  return (
    <div className="explorer-toolbar">
      <div className="explorer-nav">
        <button
          type="button"
          className="explorer-tool"
          aria-label="后退"
          title="后退"
          disabled={!canBack}
          onClick={onBack}
        >
          <ArrowLeft size={15} />
        </button>
        <button
          type="button"
          className="explorer-tool"
          aria-label="前进"
          title="前进"
          disabled={!canForward}
          onClick={onForward}
        >
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          className="explorer-tool"
          aria-label="刷新"
          title="刷新"
          disabled={!hasSelection}
          onClick={onRefresh}
        >
          <RefreshCw size={14} />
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
      <div className="explorer-view-toggle" role="group" aria-label="视图模式">
        <button
          type="button"
          className={viewMode === 'list' ? 'active' : ''}
          title="列表"
          aria-label="列表视图"
          onClick={() => onChangeView('list')}
        >
          <List size={14} />
        </button>
        <button
          type="button"
          className={viewMode === 'grid' ? 'active' : ''}
          title="网格"
          aria-label="网格视图"
          onClick={() => onChangeView('grid')}
        >
          <LayoutGrid size={14} />
        </button>
      </div>
      <div className="explorer-selection-tools">
        {selectedCount > 0 && (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="explorer-tool"
                  aria-label="下载所选"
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
              <TooltipContent>下载所选</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="explorer-tool"
                  aria-label="二维码分享"
                  disabled={!singleFileSelected}
                  onClick={onShareSelectionQr}
                >
                  <QrCode size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent>二维码分享</TooltipContent>
            </Tooltip>
          </>
        )}
        <button
          type="button"
          className="explorer-select-all"
          disabled={!hasSelection || entriesCount === 0}
          onClick={onToggleSelectAll}
        >
          <ListChecks size={14} />
          <span>{allSelected ? '取消全选' : '全选'}</span>
        </button>
      </div>
      {loading && <Loader2 size={15} className="spin" />}
    </div>
  )
}
