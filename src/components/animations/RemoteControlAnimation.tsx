interface RemoteControlAnimationProps {
  /** controller：本机正在遥控对方；controlled：对方正在遥控本机 */
  role?: 'controller' | 'controlled'
  /** 对方设备平台，用于选择电脑或手机图标 */
  peerPlatform?: string
}

/** 设备列表头像位：存在远程控制关系时替换头像 */
export default function RemoteControlAnimation({
  role = 'controller',
  peerPlatform,
}: RemoteControlAnimationProps) {
  const android = (peerPlatform || '').toLowerCase().includes('android')
  // 被遥控的一端在右侧显示光标与脉冲：本机遥控对方时右侧是对方，被遥控时右侧是遥控方
  const remoteOnRight = role === 'controller'
  const active = remoteOnRight
    ? { x: android ? 30.3 : 32, y: android ? 19.5 : 19.25, rx: android ? 5.6 : 7.4 }
    : { x: 10, y: 19.25, rx: 7.4 }
  const cursor = `M${active.x - 1.9} ${active.y - 2.6} v4 l1-.9 .65 1.45 .75-.4 -.65-1.45 1.25-.15 z`
  return (
    <svg className="block h-full w-full" viewBox="0 0 42 42" fill="none" aria-hidden="true">
      {/* 本机：电脑 */}
      <g
        stroke="#fff"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={remoteOnRight ? 0.92 : 0.5}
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
          opacity={remoteOnRight ? 0.5 : 0.92}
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
          opacity={remoteOnRight ? 0.5 : 0.92}
        >
          <rect x="26.5" y="15" width="11" height="8.5" rx="1.6" />
          <path d="M30 27h4M32 23.5V27" />
        </g>
      )}

      {/* 远程控制链路 */}
      <path
        d="M16.5 19.25h9.5"
        stroke="#fff"
        strokeOpacity="0.4"
        strokeWidth="1.2"
        strokeDasharray="2 2.5"
        strokeLinecap="round"
      />

      {/* 被遥控屏幕：脉冲光圈 + 点击光标 */}
      <ellipse
        className="remote-control-ping"
        cx={active.x}
        cy={active.y}
        rx={active.rx}
        ry={active.rx * 0.82}
        stroke="#fff"
        strokeWidth="1"
      />
      <path className="remote-control-cursor" d={cursor} fill="#fff" />
    </svg>
  )
}
