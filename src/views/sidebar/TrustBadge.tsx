import type { ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { useT } from '../../i18n'

/**
 * 信任徽标分三个层级：
 * - 绝对信任（level 2）：双盾
 * - 普通信任（level 1）：单盾
 * - 陌生设备（level 0）：无盾
 */
export function TrustBadge({ level }: { level: number }) {
  const t = useT()
  const absolute = level >= 2
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={`trust-shield level-${absolute ? 2 : 1}`}
          aria-label={absolute ? t('sidebar.trustAbsolute') : t('sidebar.trustNormal')}
        >
          {absolute ? (
            <>
              <ShieldCheck size={13} strokeWidth={2.2} />
              <ShieldCheck size={13} strokeWidth={2.2} />
            </>
          ) : (
            <ShieldCheck size={13} strokeWidth={2.2} />
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>{absolute ? t('sidebar.trustAbsolute') : t('sidebar.trustNormal')}</TooltipContent>
    </Tooltip>
  )
}

/** 侧边栏入口图标容器：收藏消息与影分身共用 */
export function EntryIcon({ tone, children }: { tone: 'favorite' | 'shadow'; children: ReactNode }) {
  return (
    <span className={tone === 'favorite' ? 'important-entry-icon' : 'shadow-avatar'}>
      {children}
    </span>
  )
}
