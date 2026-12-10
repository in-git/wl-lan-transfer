interface TransferFlowProps {
  /** 当前传输速度（字节/秒），决定动画快慢 */
  speed: number
  /** 暂停时冻结动画 */
  paused?: boolean
  /** true 为本机发出，false 为接收 */
  out?: boolean
  /** 对方设备平台，用于按真实设备显示电脑或手机 */
  peerPlatform?: string
}

/** 大文件传输动画：两端设备按实际设备类型绘制，文件沿链路移动 */
export default function TransferFlow({
  speed,
  paused = false,
  out = true,
  peerPlatform,
}: TransferFlowProps) {
  const mbps = speed / (1024 * 1024)
  const level = mbps >= 10 ? 'turbo' : mbps >= 3 ? 'fast' : 'slow'
  const className = [
    'transfer-flow',
    out ? 'out' : 'in',
    `level-${level}`,
    paused ? 'is-paused' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const peerMobile = (peerPlatform || '').toLowerCase().includes('android')
  // 左端为发送方、右端为接收方；本机固定为电脑
  const leftMobile = !out && peerMobile
  const rightMobile = out && peerMobile

  // 暂停时设备屏幕内的文件图标
  const deviceFiles = (xs: number[], y: number, width: number, height: number) => (
    <g className="transfer-device-files">
      {xs.map((x) => (
        <g key={x}>
          <rect x={x} y={y} width={width} height={height} rx={1.5} />
          <path
            d={`M${x + width * 0.25} ${y + height * 0.4}h${width * 0.5}M${x + width * 0.25} ${y + height * 0.65}h${width * 0.5}`}
          />
        </g>
      ))}
    </g>
  )

  return (
    <svg className={className} viewBox="0 0 240 40" fill="none" aria-hidden="true">
      {leftMobile ? (
        <g className="transfer-device">
          <rect x="14" y="7" width="24" height="26" rx="4" />
          <path d="M23 30h6" />
          {deviceFiles([15, 23, 31], 15, 6, 10)}
        </g>
      ) : (
        <g className="transfer-device">
          <rect x="6" y="8" width="38" height="24" rx="4" />
          <path d="M20 32v4h10v-4" />
          {deviceFiles([10, 20, 30], 14, 8, 11)}
        </g>
      )}
      {rightMobile ? (
        <g className="transfer-device">
          <rect x="196" y="7" width="24" height="26" rx="4" />
          <path d="M205 30h6" />
          {deviceFiles([202, 209], 15, 6, 10)}
        </g>
      ) : (
        <g className="transfer-device">
          <rect x="196" y="8" width="38" height="24" rx="4" />
          <path d="M210 32v4h10v-4" />
          {deviceFiles([205, 216], 14, 8, 11)}
        </g>
      )}
      <g transform="translate(50 20)">
        <g className="transfer-file">
          <rect x="-7" y="-9" width="14" height="18" rx="2" />
          <path d="M-3.5 -4h7M-3.5 0h7" />
        </g>
      </g>
    </svg>
  )
}
