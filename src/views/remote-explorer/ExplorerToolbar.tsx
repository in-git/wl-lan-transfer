import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Download,
  FolderInput,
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
  selectedCount: number
  singleFileSelected: boolean
  migrating: boolean
  canMigrate: boolean
  onBack: () => void
  onForward: () => void
  onRefresh: () => void
  onGoTo: (index: number) => void
  onChangeView: (mode: 'list' | 'grid') => void
  onDownloadSelection: () => void
  onCopySelection: () => void
  onShareSelectionQr: () => void
  onMigrateFolder: () => void
}

export default function ExplorerToolbar({
  crumbs,
  canBack,
  canForward,
  hasSelection,
  loading,
  viewMode,
  zipping,
  selectedCount,
  singleFileSelected,
  migrating,
  canMigrate,
  onBack,
  onForward,
  onRefresh,
  onGoTo,
  onChangeView,
  onDownloadSelection,
  onCopySelection,
  onShareSelectionQr,
  onMigrateFolder,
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
                  aria-label={t('ui.copyClipboard')}
                  title={t('ui.copyClipboard')}
                  onClick={onCopySelection}
                >
                  <Copy size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('ui.copyClipboard')}</TooltipContent>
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
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="explorer-tool explorer-migrate-tool"
            aria-label={t('ui.migrateAll')}
            title={t('ui.migrateAll')}
            disabled={!canMigrate || migrating}
            onClick={onMigrateFolder}
          >
            {migrating ? <Loader2 size={14} className="spin" /> : <FolderInput size={14} />}
          </button>
        </TooltipTrigger>
        <TooltipContent>{t('ui.migrateAll')}</TooltipContent>
      </Tooltip>
      {loading && <Loader2 size={15} className="spin" />}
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
    </div>
  )
}
