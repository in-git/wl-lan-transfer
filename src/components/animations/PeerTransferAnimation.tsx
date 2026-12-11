interface PeerTransferAnimationProps {
  /** 对方设备平台，用于选择电脑或手机图标 */
  peerPlatform?: string
}

/** 设备列表头像位：本机与对方设备之间传输文件 */
export default function PeerTransferAnimation({ peerPlatform }: PeerTransferAnimationProps) {
  const android = (peerPlatform || '').toLowerCase().includes('android')
  return (
    <svg className="block h-full w-full" viewBox="0 0 42 42" fill="none" aria-hidden="true">
      {/* 本机：电脑 */}
      <g
        stroke="#fff"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.92"
      >
        <rect x="4.5" y="15" width="11" height="8.5" rx="1.6" />
        <path d="M8 27h4M10 23.5V27" />
      </g>

      {/* 对方：按平台显示电脑或手机 */}
      {android ? (
        <g
          stroke="#fff"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.92"
        >
          <rect x="26.5" y="12.5" width="7.5" height="14" rx="2" />
          <path d="M29.3 24h2" />
        </g>
      ) : (
        <g
          stroke="#fff"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity="0.92"
        >
          <rect x="26.5" y="15" width="11" height="8.5" rx="1.6" />
          <path d="M30 27h4M32 23.5V27" />
        </g>
      )}

      {/* 传输链路 */}
      <path
        d="M16.5 21h9.5"
        stroke="#fff"
        strokeOpacity="0.45"
        strokeWidth="1.2"
        strokeDasharray="2 2.5"
        strokeLinecap="round"
      />

      {/* 移动的文件 */}
      <g className="peer-transfer-file">
        <rect x="16" y="16.5" width="5" height="6.5" rx="1.2" fill="#fff" />
        <path
          d="M17.6 18.5h1.8M17.6 20.3h1.8"
          stroke="var(--accent)"
          strokeWidth="0.8"
          strokeLinecap="round"
        />
      </g>
    </svg>
  )
}
