/** 收藏消息空状态动画：消息气泡不断抛入篮子 */
export default function FavoriteMessagesAnimation() {
  return (
    <svg
      className="favorite-messages-art"
      viewBox="0 0 200 120"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g
        className="fav-basket"
        fill="none"
        stroke="var(--accent)"
        strokeOpacity="0.55"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M62 80h76l-10 29H72z" fill="color-mix(in srgb, var(--accent) 8%, var(--panel))" />
        <ellipse cx="100" cy="80" rx="38" ry="6" fill="color-mix(in srgb, var(--accent) 10%, var(--panel))" />
        <path d="M72 89h56M75 97h50M78 105h44" strokeWidth="1.2" opacity="0.75" />
        <path d="M84 84l-3 23M100 84v23M116 84l3 23" strokeWidth="1.2" opacity="0.45" />
      </g>

      <g className="fav-msg-bubble c1">
        <rect
          x="24"
          y="16"
          width="28"
          height="21"
          rx="7"
          fill="color-mix(in srgb, var(--accent) 18%, var(--panel))"
          stroke="var(--accent)"
          strokeWidth="1.4"
        />
        <path
          d="M32 24h12M32 29h8"
          stroke="var(--accent)"
          strokeOpacity="0.8"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path d="M30 37l-2 4 5-4z" fill="var(--accent)" fillOpacity="0.65" />
      </g>

      <g className="fav-msg-bubble c2">
        <rect
          x="50"
          y="6"
          width="28"
          height="21"
          rx="7"
          fill="color-mix(in srgb, var(--accent) 18%, var(--panel))"
          stroke="var(--accent)"
          strokeWidth="1.4"
        />
        <path
          d="M58 14h12M58 19h8"
          stroke="var(--accent)"
          strokeOpacity="0.8"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path d="M56 27l-2 4 5-4z" fill="var(--accent)" fillOpacity="0.65" />
      </g>

      <g className="fav-msg-bubble c3">
        <rect
          x="74"
          y="14"
          width="28"
          height="21"
          rx="7"
          fill="color-mix(in srgb, var(--accent) 18%, var(--panel))"
          stroke="var(--accent)"
          strokeWidth="1.4"
        />
        <path
          d="M82 22h12M82 27h8"
          stroke="var(--accent)"
          strokeOpacity="0.8"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path d="M80 35l-2 4 5-4z" fill="var(--accent)" fillOpacity="0.65" />
      </g>
    </svg>
  )
}
