import { Monitor, Smartphone } from 'lucide-react'
import { cn } from '../lib/utils'
import { useT } from '../i18n'

interface AvatarProps {
  name: string
  size?: number
  status?: 'online' | 'offline' | 'none'
  platform?: string
  className?: string
}

function toneOf(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) % 5
  }
  return hash
}

function isDesktopPlatform(platform?: string): boolean {
  const value = (platform || '').toLowerCase()
  return value.includes('win') || value.includes('desktop') || value.includes('pc')
}

function isAndroidPlatform(platform?: string): boolean {
  return (platform || '').toLowerCase().includes('android')
}

/** 头像底色按名字哈希取色，避免同名不同色抖动 */
const TONE_CLASS = [
  'bg-tone-blue-soft text-tone-blue',
  'bg-tone-purple-soft text-tone-purple',
  'bg-tone-green-soft text-tone-green',
  'bg-tone-orange-soft text-tone-orange',
  'bg-tone-pink-soft text-tone-pink',
]

export default function Avatar({
  name,
  size = 40,
  status = 'none',
  platform,
  className = '',
}: AvatarProps) {
  const t = useT()
  const tone = toneOf(name || '?')
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?'
  const desktop = isDesktopPlatform(platform)
  const android = isAndroidPlatform(platform)
  const iconSize = Math.max(16, Math.round(size * 0.5))

  return (
    <div
      className={cn(
        'relative inline-flex flex-none select-none items-center justify-center rounded-full font-bold tracking-[0.5px] shadow-[inset_0_0_0_1px_var(--separator)]',
        TONE_CLASS[tone % TONE_CLASS.length],
        status === 'online' && 'bg-primary text-primary-foreground [&_svg]:text-primary-foreground',
        status === 'offline' &&
          'bg-avatar-offline text-avatar-offline-fg shadow-[inset_0_0_0_1px_var(--avatar-offline-fg)]',
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(12, Math.round(size * 0.4)),
      }}
      title={desktop ? t('file.windowsDevice') : android ? t('file.androidDevice') : undefined}
    >
      {desktop ? (
        <Monitor size={iconSize} strokeWidth={1.8} aria-label={t('file.windowsDevice')} />
      ) : android ? (
        <Smartphone size={iconSize} strokeWidth={1.8} aria-label={t('file.androidDevice')} />
      ) : (
        <span>{initial}</span>
      )}
      {status !== 'none' && (
        <i
          className={cn(
            'absolute -right-px -bottom-px size-3 rounded-full border-2 border-card',
            status === 'online' ? 'bg-primary' : 'bg-avatar-offline-fg',
          )}
        />
      )}
    </div>
  )
}
