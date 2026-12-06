import { IconRadar } from '../../components/Icons'

export default function EmptyStateView() {
  return (
    <div className="empty-state">
      <div className="radar-visual">
        <span className="radar-ring ring-1" />
        <span className="radar-ring ring-2" />
        <span className="radar-ring ring-3" />
        <span className="radar-core">
          <IconRadar size={44} />
        </span>
      </div>
      <h2>文龙局域网传输</h2>
      <div className="empty-tips">
        <span>自动发现局域网设备</span>
        <span>任意文件类型</span>
        <span>无需登录</span>
      </div>
    </div>
  )
}
