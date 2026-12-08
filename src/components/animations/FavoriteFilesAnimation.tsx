/** 收藏文件空状态动画：列表中的文件依次飞入电脑 */
export default function FavoriteFilesAnimation() {
  return (
    <svg
      className="favorite-files-art"
      viewBox="0 0 200 120"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="12"
        y="24"
        width="72"
        height="72"
        rx="10"
        fill="var(--panel)"
        stroke="var(--separator)"
        strokeWidth="1.5"
      />

      <g
        fill="var(--accent)"
        fillOpacity="0.12"
        stroke="var(--accent)"
        strokeOpacity="0.28"
        strokeWidth="1.2"
      >
        <rect x="24" y="36" width="12" height="12" rx="3" />
        <rect x="24" y="56" width="12" height="12" rx="3" />
        <rect x="24" y="76" width="12" height="12" rx="3" />
      </g>

      <g fill="var(--separator)" opacity="0.7">
        <rect x="42" y="39" width="30" height="3" rx="1.5" />
        <rect x="42" y="45" width="18" height="3" rx="1.5" />
        <rect x="42" y="59" width="24" height="3" rx="1.5" />
        <rect x="42" y="65" width="16" height="3" rx="1.5" />
        <rect x="42" y="79" width="27" height="3" rx="1.5" />
        <rect x="42" y="85" width="14" height="3" rx="1.5" />
      </g>

      <path
        className="fav-files-path"
        d="M86 59c10 0 26-3 38-3"
        stroke="var(--label-3)"
        strokeWidth="1.6"
        strokeDasharray="3 6"
        strokeLinecap="round"
        opacity="0.45"
      />

      <g
        fill="none"
        stroke="var(--separator)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="124" y="34" width="60" height="42" rx="7" fill="var(--panel)" />
        <path d="M154 76v8M142 85h24" />
      </g>
      <g
        fill="none"
        stroke="var(--label-3)"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.45"
      >
        <path d="M134 46h20M134 54h30" />
      </g>

      <g className="fav-files-card c1">
        <rect
          x="72"
          y="52"
          width="13"
          height="15"
          rx="3"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.5"
        />
        <path
          d="M76 58h5M76 62h3"
          stroke="var(--accent)"
          strokeOpacity="0.5"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
      <g className="fav-files-card c2">
        <rect
          x="72"
          y="52"
          width="13"
          height="15"
          rx="3"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.5"
        />
        <path
          d="M76 58h5M76 62h3"
          stroke="var(--accent)"
          strokeOpacity="0.5"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
      <g className="fav-files-card c3">
        <rect
          x="72"
          y="52"
          width="13"
          height="15"
          rx="3"
          fill="var(--panel)"
          stroke="var(--accent)"
          strokeOpacity="0.5"
        />
        <path
          d="M76 58h5M76 62h3"
          stroke="var(--accent)"
          strokeOpacity="0.5"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  )
}
