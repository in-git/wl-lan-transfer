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
    ? {
        x: android ? 30.25 : 31,
        y: android ? 20.5 : 20,
        rx: android ? 5 : 6,
      }
    : { x: 11, y: 20, rx: 6 }
  const cursor = `M${active.x - 1.9} ${active.y - 2.6} v4 l1-.9 .65 1.45 .75-.4 -.65-1.45 1.25-.15 z`
  return (
    <svg className="block h-full w-full" viewBox="0 0 42 42" fill="none" aria-hidden="true">
      {/* 本机：电脑 */}
      <g
        className="remote-control-device remote-control-device-left"
        stroke="#fff"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={remoteOnRight ? 0.92 : 0.5}
      >
        <rect x="6.5" y="16.5" width="9" height="7" rx="1.4" />
        <path d="M9.5 26h3.5M11.25 23.5V26" />
      </g>

      {/* 对方：按平台显示电脑或手机 */}
      {android ? (
        <g
          className="remote-control-device remote-control-device-right"
          stroke="#fff"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={remoteOnRight ? 0.5 : 0.92}
        >
          <rect x="27" y="14.5" width="6.5" height="12" rx="1.8" />
          <path d="M29.6 24h1.8" />
        </g>
      ) : (
        <g
          className="remote-control-device remote-control-device-right"
          stroke="#fff"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={remoteOnRight ? 0.5 : 0.92}
        >
          <rect x="26.5" y="16.5" width="9" height="7" rx="1.4" />
          <path d="M29.5 26h3.5M31.25 23.5V26" />
        </g>
      )}

      {/* 远程控制链路 */}
      <path
        d="M15.5 20h11"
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
