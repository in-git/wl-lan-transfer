import { CircleStop, Eye } from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from './ui/tooltip'
import { useT } from '../i18n'

interface SharedAccessItem {
  peerId: string
  peerName: string
  roots: string[]
}

interface SharedAccessBannerProps {
  items: SharedAccessItem[]
  onDisconnect: (peerId: string) => void
}

/** 本机被远程访问时的全局提示条 */
export function SharedAccessBanner({ items, onDisconnect }: SharedAccessBannerProps) {
  const t = useT()
  if (items.length === 0) return null

  return (
    <div className="shared-access-banners">
      {items.map((item) => (
        <div key={item.peerId} className="shared-access-banner">
          <span className="shared-access-dot" aria-hidden="true" />
          <Eye size={15} />
          <span className="shared-access-text">
            {t('sharedAccess.controlling', { name: item.peerName || t('app.peerDevice') })}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="shared-access-close"
                aria-label={t('sharedAccess.stop')}
                onClick={() => onDisconnect(item.peerId)}
              >
                <CircleStop size={14} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('sharedAccess.stop')}</TooltipContent>
          </Tooltip>
        </div>
      ))}
    </div>
  )
}
