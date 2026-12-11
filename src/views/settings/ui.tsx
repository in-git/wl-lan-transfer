import type { KeyboardEvent, ReactNode } from 'react'

const isAndroid = /Android/i.test(navigator.userAgent)

/** 设置页基础行：左侧标题/说明 + 右侧控件；传入 onClick 时整行可点击 */
export function QqRow({
  label,
  hint,
  children,
  onClick,
}: {
  label: string
  hint?: string
  children: ReactNode
  onClick?: () => void
}) {
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onClick?.()
    }
  }
  return (
    <div
      className={`settings-row${onClick ? ' clickable' : ''}`}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={onClick ? handleKeyDown : undefined}
    >
      <div className="settings-row-copy">
        <div className="settings-row-title">{label}</div>
        {hint && <div className="settings-row-hint">{hint}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  )
}

export function QqCard({ children }: { children: ReactNode }) {
  return <div className="settings-card">{children}</div>
}

export function QqSwitch({
  checked,
  label,
  onChange,
}: {
  checked: boolean
  label: string
  onChange: (value: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      className={`settings-switch${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  )
}

export { isAndroid }
