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
      <h2>选择一台设备开始聊天</h2>
      <p>双击左侧在线设备，打开聊天窗口，发送文件、视频或任意格式的内容</p>
      <div className="empty-tips">
        <span>自动发现局域网设备</span>
        <span>任意文件类型</span>
        <span>无需登录</span>
      </div>
    </div>
  )
}
