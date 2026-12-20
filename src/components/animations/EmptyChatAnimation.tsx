/** 空会话动画：两台电脑之间往返发送数据包 */
export default function EmptyChatAnimation() {
  return (
    <svg
      className="chat-empty-anim block h-auto w-[176px] overflow-visible"
      viewBox="0 0 200 120"
      width="176"
      height="106"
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
        <rect x="18" y="30" width="58" height="40" rx="7" fill="var(--panel)" />
        <path d="M47 70v8M34 79h26" />
        <rect x="124" y="30" width="58" height="40" rx="7" fill="var(--panel)" />
        <path d="M153 70v8M140 79h26" />
      </g>
      <g
        fill="none"
        stroke="var(--label-3)"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.5"
      >
        <path d="M28 42h18M28 50h26" />
        <path d="M134 42h18M134 50h26" />
      </g>
      <path
        className="sf-trail opacity-40 [stroke-dasharray:3_7]"
        d="M80 50h40"
        fill="none"
        stroke="var(--label-3)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <rect
        className="sf-packet sf-p1 opacity-0"
        x="80"
        y="47.5"
        width="8"
        height="5"
        rx="2.5"
        fill="var(--accent)"
      />
      <rect
        className="sf-packet sf-p2 rtl opacity-0"
        x="114"
        y="47.5"
        width="8"
        height="5"
        rx="2.5"
        fill="var(--accent)"
      />
      <rect
        className="sf-packet sf-p3 opacity-0"
        x="80"
        y="47.5"
        width="8"
        height="5"
        rx="2.5"
        fill="var(--accent)"
      />
    </svg>
  )
}
