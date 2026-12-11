import type { DragEvent } from 'react'
import type { FileAction } from '../FileActions'
import type { FileTier } from '../../../lib/format'

export interface FileCardProps {
  fileName?: string | null
  size: number
  /** 小 / 中 / 大三档，决定使用哪张卡片组件 */
  tier: FileTier
  /** 页脚状态文案：已完成、发送失败、正在发送 · 62% 等 */
  statusText: string
  /** 状态颜色类名，如 failed */
  statusClassName?: string
  transferred?: number
  /** 后端记录的传输耗时（毫秒），完成态优先使用 */
  durationMs?: number
  /** 是否处于发送 / 接收中，用于计算速度 */
  active?: boolean
  paused?: boolean
  /** 对方离线：圆环按暂停态展示，不显示传输进度 */
  offlinePaused?: boolean
  /** 发送方向：true 本机发出，false 接收 */
  isOut?: boolean
  /** 对方设备平台，用于传输动画按真实设备绘制 */
  peerPlatform?: string
  /** 卡片操作：大文件渲染在底部栏，小 / 中文件渲染在页脚 */
  actions?: FileAction[]
  /** 大文件传输中：暂停 / 重传 / 取消 / 删除，统一并入底部操作栏 */
  transferActions?: FileAction[]
  className?: string
  onClick?: () => void
  draggable?: boolean
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void
}
