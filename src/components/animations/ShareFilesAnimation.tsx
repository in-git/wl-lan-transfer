import { useT } from '../../i18n'

/** 共享文件动画：文件卡片在两台设备之间往返传输 */
export default function ShareFilesAnimation() {
  const t = useT()
  return (
    <svg
      className="share-files-art"
      viewBox="0 0 160 96"
      fill="none"
      role="img"
      aria-label={t('remote.shareFilesAria')}
    >
      <defs>
        <linearGradient id="share-files-folder" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--accent)" stopOpacity="0.2" />
          <stop offset="1" stopColor="var(--accent)" stopOpacity="0.06" />
        </linearGradient>
      </defs>

      <path
        className="share-files-path"
        d="M54 55C69 25 91 25 106 55"
        stroke="var(--separator)"
        strokeWidth="1.5"
        strokeDasharray="4 6"
        strokeLinecap="round"
      />

      <g className="share-files-folder">
        <rect
          x="12"
          y="30"
          width="40"
          height="30"
          rx="5"
          fill="url(#share-files-folder)"
          stroke="var(--accent)"
          strokeOpacity="0.32"
        />
        <rect
          x="16"
          y="34"
          width="32"
          height="21"
          rx="3"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.24"
        />
        <path
          d="M32 60v8M22 70h20"
          stroke="var(--accent)"
          strokeOpacity="0.32"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </g>

      <g className="share-files-folder right">
        <rect
          x="108"
          y="30"
          width="40"
          height="30"
          rx="5"
          fill="url(#share-files-folder)"
          stroke="var(--accent)"
          strokeOpacity="0.32"
        />
        <rect
          x="112"
          y="34"
          width="32"
          height="21"
          rx="3"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.24"
        />
        <path
          d="M128 60v8M118 70h20"
          stroke="var(--accent)"
          strokeOpacity="0.32"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </g>

      <g className="share-files-card">
        <rect
          x="24"
          y="43"
          width="16"
          height="18"
          rx="4"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.48"
        />
        <path
          d="M29 49h6M29 53h6M29 57h4"
          stroke="var(--accent)"
          strokeOpacity="0.48"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
      <g className="share-files-card delayed">
        <rect
          x="24"
          y="43"
          width="16"
          height="18"
          rx="4"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.48"
        />
        <path
          d="M29 49h6M29 53h6M29 57h4"
          stroke="var(--accent)"
          strokeOpacity="0.48"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  )
}
