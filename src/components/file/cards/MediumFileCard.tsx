import CompactPaperCard from './CompactPaperCard'
import type { FileCardProps } from './types'

/** 中文件卡：100MB–1GB，线性进度条 + 发送中暂停 / 取消 */
export default function MediumFileCard(props: FileCardProps) {
  return <CompactPaperCard {...props} tier="medium" />
}
