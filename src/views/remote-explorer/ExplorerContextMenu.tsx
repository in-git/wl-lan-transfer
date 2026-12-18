import { Download, ExternalLink, Package, QrCode } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '../../components/ui/context-menu'
import { useT } from '../../i18n'
import type { RemoteEntry } from '../../types'

interface ExplorerContextMenuProps {
  entry: RemoteEntry
  targetItems: RemoteEntry[]
  zipping: boolean
  onOpen: () => void
  onDownload: () => void
  onShowQr: () => void
  onZip: () => void
}

/** 列表行与网格卡片共用的右键菜单 */
export default function ExplorerContextMenu({
  entry,
  targetItems,
  zipping,
  onOpen,
  onDownload,
  onShowQr,
  onZip,
}: ExplorerContextMenuProps) {
  const t = useT()
  return (
    <ContextMenuContent>
      <ContextMenuItem onSelect={onOpen}>
        <ExternalLink size={14} />
        {entry.isDir ? t('remote.openFolder') : t('common.open')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={onDownload}>
        <Download size={14} />
        {t('remote.download')}
      </ContextMenuItem>
      {!entry.isDir && (
        <ContextMenuItem onSelect={onShowQr}>
          <QrCode size={14} />
          {t('remote.shareQr')}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        disabled={zipping}
        onSelect={onZip}
      >
        <Package size={14} />
        {t('remote.zipDownload')}
      </ContextMenuItem>
    </ContextMenuContent>
  )
}
