import CompactPaperCard from './CompactPaperCard'
import type { FileCardProps } from './types'

/** 小文件卡：<100MB，线性进度条 + 页脚状态 */
export default function SmallFileCard(props: FileCardProps) {
  return <CompactPaperCard {...props} tier="small" />
}
