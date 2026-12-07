import { CircleStop, Eye } from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from './ui/tooltip'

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
  if (items.length === 0) return null

  return (
    <div className="shared-access-banners">
      {items.map((item) => (
        <div key={item.peerId} className="shared-access-banner">
          <span className="shared-access-dot" aria-hidden="true" />
          <Eye size={15} />
          <span className="shared-access-text">
            「{item.peerName || '对方设备'}」正在控制本机文件
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="shared-access-close"
                aria-label="停止共享并断开访问"
                onClick={() => onDisconnect(item.peerId)}
              >
                <CircleStop size={14} />
              </button>
            </TooltipTrigger>
            <TooltipContent>停止共享并断开访问</TooltipContent>
          </Tooltip>
        </div>
      ))}
    </div>
  )
}
