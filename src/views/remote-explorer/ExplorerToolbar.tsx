import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  ArrowUpNarrowWide,
  Copy,
  Download,
  FileUp,
  FolderUp,
  LayoutGrid,
  List,
  Loader2,
  QrCode,
  RefreshCw,
  Upload,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { useT } from '../../i18n'
import type { Crumb, TimeSortOrder } from './helpers'

interface ExplorerToolbarProps {
  crumbs: Crumb[]
  canBack: boolean
  canForward: boolean
  hasSelection: boolean
  loading: boolean
  uploading: boolean
  viewMode: 'list' | 'grid'
  sortOrder: TimeSortOrder
  zipping: boolean
  selectedCount: number
  singleFileSelected: boolean
  onBack: () => void
  onForward: () => void
  onRefresh: () => void
  onToggleSort: () => void
  onGoTo: (index: number) => void
  onChangeView: (mode: 'list' | 'grid') => void
  onUploadFiles: () => void
  onUploadFolder: () => void
  onDownloadSelection: () => void
  onCopySelection: () => void
  onShareSelectionQr: () => void
}

export default function ExplorerToolbar({
  crumbs,
  canBack,
  canForward,
  hasSelection,
  loading,
  uploading,
  viewMode,
  sortOrder,
  zipping,
  selectedCount,
  singleFileSelected,
  onBack,
  onForward,
  onRefresh,
  onToggleSort,
  onGoTo,
  onChangeView,
  onUploadFiles,
  onUploadFolder,
  onDownloadSelection,
  onCopySelection,
  onShareSelectionQr,
}: ExplorerToolbarProps) {
  const t = useT()

  return (
    <div className="explorer-toolbar">
      <div className="explorer-nav">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="explorer-tool"
              aria-label={t('remote.back')}
              disabled={!canBack}
              onClick={onBack}
            >
              <ArrowLeft size={15} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('remote.back')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="explorer-tool"
              aria-label={t('remote.forward')}
              disabled={!canForward}
              onClick={onForward}
            >
              <ArrowRight size={15} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('remote.forward')}</TooltipContent>
        </Tooltip>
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
      {selectedCount > 0 && (
        <div className="explorer-selection-tools">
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
            <TooltipContent side="bottom">{t('remote.downloadSelected')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="explorer-tool"
                aria-label={t('ui.copyClipboard')}
                onClick={onCopySelection}
              >
                <Copy size={14} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('ui.copyClipboard')}</TooltipContent>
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
            <TooltipContent side="bottom">{t('remote.shareQr')}</TooltipContent>
          </Tooltip>
        </div>
      )}
      {loading && <Loader2 size={15} className="spin" />}
      <div className="explorer-tools">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="explorer-tool"
              aria-label={t('remote.refresh')}
              disabled={!hasSelection}
              onClick={onRefresh}
            >
              <RefreshCw size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('remote.refresh')}</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="explorer-tool explorer-upload-tool"
                  aria-label={t('remote.upload')}
                  disabled={!hasSelection || uploading}
                >
                  {uploading ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Upload size={14} />
                  )}
                </button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom">{t('remote.upload')}</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onUploadFiles}>
              <FileUp size={14} />
              {t('remote.uploadFiles')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onUploadFolder}>
              <FolderUp size={14} />
              {t('remote.uploadFolder')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="explorer-tool"
              aria-label={t('ui.sortByTime')}
              onClick={onToggleSort}
            >
              {sortOrder === 'asc' ? (
                <ArrowUpNarrowWide size={14} />
              ) : sortOrder === 'desc' ? (
                <ArrowDownWideNarrow size={14} />
              ) : (
                <ArrowUpDown size={14} />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('ui.sortByTime')}</TooltipContent>
        </Tooltip>
        <div className="explorer-view-toggle">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={viewMode === 'grid' ? t('remote.listView') : t('remote.gridView')}
                onClick={() => onChangeView(viewMode === 'grid' ? 'list' : 'grid')}
              >
                {viewMode === 'grid' ? <List size={14} /> : <LayoutGrid size={14} />}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {viewMode === 'grid' ? t('remote.listView') : t('remote.gridView')}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  )
}
