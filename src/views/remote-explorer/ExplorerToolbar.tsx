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
  Search,
  Upload,
  X,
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
  searchOpen: boolean
  searchQuery: string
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
  onOpenSearch: () => void
  onCloseSearch: () => void
  onSearchQueryChange: (value: string) => void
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
  searchOpen,
  searchQuery,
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
  onOpenSearch,
  onCloseSearch,
  onSearchQueryChange,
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
        {searchOpen ? (
          <div className="explorer-search">
            <Search size={14} className="explorer-search-icon" />
            <input
              autoFocus
              type="text"
              className="explorer-search-input"
              value={searchQuery}
              placeholder={t('remote.searchFiles')}
              aria-label={t('remote.searchFiles')}
              onChange={(event) => onSearchQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') onCloseSearch()
              }}
            />
            <button
              type="button"
              className="explorer-search-close"
              aria-label={t('chat.closeSearch')}
              onClick={onCloseSearch}
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <>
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
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="explorer-tool"
                  aria-label={t('remote.searchFiles')}
                  disabled={!hasSelection}
                  onClick={onOpenSearch}
                >
                  <Search size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{t('remote.searchFiles')}</TooltipContent>
            </Tooltip>
          </>
        )}
      </div>
    </div>
  )
}
