import { Monitor, Smartphone } from 'lucide-react'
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
      className={`avatar ${className}`}
      data-tone={tone}
      data-status={status}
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
      {status !== 'none' && <i className={`avatar-status ${status}`} />}
    </div>
  )
}
