interface AvatarProps {
  name: string
  size?: number
  status?: 'online' | 'offline' | 'none'
  className?: string
}

function hueOf(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) % 360
  }
  return hash
}

export default function Avatar({ name, size = 40, status = 'none', className = '' }: AvatarProps) {
  const hue = hueOf(name || '?')
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?'
  return (
    <div
      className={`avatar ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(12, Math.round(size * 0.4)),
        background: `linear-gradient(140deg, hsl(${hue} 82% 64%), hsl(${(hue + 48) % 360} 74% 48%))`,
      }}
    >
      <span>{initial}</span>
      {status !== 'none' && <i className={`avatar-status ${status}`} />}
    </div>
  )
}
