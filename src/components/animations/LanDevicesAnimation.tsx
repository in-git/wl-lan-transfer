/** 空状态动画：两台电脑与一台手机相互传送文件 */
export default function LanDevicesAnimation() {
  return (
    <svg
      className="lan-devices-anim"
      viewBox="0 0 240 180"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g
        fill="none"
        stroke="var(--separator)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="16" y="34" width="78" height="52" rx="8" fill="var(--panel)" />
        <path d="M55 86v9M43 95h24" />
        <rect x="146" y="34" width="78" height="52" rx="8" fill="var(--panel)" />
        <path d="M185 86v9M173 95h24" />
        <rect x="103" y="112" width="34" height="54" rx="8" fill="var(--panel)" />
        <path d="M114 120h12M112 159h16" />
      </g>

      <g
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.32"
      >
        <path d="M28 50h18M28 58h34" />
        <path d="M158 50h18M158 58h34" />
        <path d="M112 132h16M112 140h10" />
      </g>

      <g
        fill="none"
        stroke="var(--label-3)"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.45"
        strokeDasharray="3 7"
      >
        <path d="M94 60h52" />
        <path d="M55 96l48 34" />
        <path d="M185 96l-48 34" />
      </g>

      <rect
        className="ld-packet ld-p1"
        x="89.5"
        y="57"
        width="9"
        height="6"
        rx="3"
        fill="var(--accent)"
      />
      <rect
        className="ld-packet ld-p2"
        x="141.5"
        y="57"
        width="9"
        height="6"
        rx="3"
        fill="var(--accent)"
      />
      <rect
        className="ld-packet ld-p3"
        x="50.5"
        y="93"
        width="9"
        height="6"
        rx="3"
        fill="var(--accent)"
      />
      <rect
        className="ld-packet ld-p4"
        x="98.5"
        y="127"
        width="9"
        height="6"
        rx="3"
        fill="var(--accent)"
      />
      <rect
        className="ld-packet ld-p5"
        x="180.5"
        y="93"
        width="9"
        height="6"
        rx="3"
        fill="var(--accent)"
      />
      <rect
        className="ld-packet ld-p6"
        x="132.5"
        y="127"
        width="9"
        height="6"
        rx="3"
        fill="var(--accent)"
      />
    </svg>
  )
}
