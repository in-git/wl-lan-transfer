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
          y="42"
          width="40"
          height="30"
          rx="9"
          fill="url(#share-files-folder)"
          stroke="var(--accent)"
          strokeOpacity="0.32"
        />
        <circle cx="32" cy="57" r="3" fill="var(--accent)" fillOpacity="0.5" />
      </g>

      <g className="share-files-folder right">
        <rect
          x="108"
          y="42"
          width="40"
          height="30"
          rx="9"
          fill="url(#share-files-folder)"
          stroke="var(--accent)"
          strokeOpacity="0.32"
        />
        <circle cx="128" cy="57" r="3" fill="var(--accent)" fillOpacity="0.5" />
      </g>

      <g className="share-files-card">
        <rect
          x="24"
          y="49"
          width="16"
          height="20"
          rx="4"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.48"
        />
        <path
          d="M29 55h6M29 59h6M29 63h4"
          stroke="var(--accent)"
          strokeOpacity="0.48"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
      <g className="share-files-card delayed">
        <rect
          x="24"
          y="49"
          width="16"
          height="20"
          rx="4"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.48"
        />
        <path
          d="M29 55h6M29 59h6M29 63h4"
          stroke="var(--accent)"
          strokeOpacity="0.48"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  )
}
