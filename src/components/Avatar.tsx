interface AvatarProps {
  name: string
  size?: number
  status?: 'online' | 'offline' | 'none'
  className?: string
}

function toneOf(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) % 5
  }
  return hash
}

export default function Avatar({ name, size = 40, status = 'none', className = '' }: AvatarProps) {
  const tone = toneOf(name || '?')
  const initial = (name || '?').trim().charAt(0).toUpperCase() || '?'
  return (
    <div
      className={`avatar ${className}`}
      data-tone={tone}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(12, Math.round(size * 0.4)),
      }}
    >
      <span>{initial}</span>
      {status !== 'none' && <i className={`avatar-status ${status}`} />}
    </div>
  )
}
