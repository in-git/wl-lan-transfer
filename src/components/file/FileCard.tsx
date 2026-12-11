import LargeFileCard from './cards/LargeFileCard'
import MediumFileCard from './cards/MediumFileCard'
import SmallFileCard from './cards/SmallFileCard'
import type { FileCardProps } from './cards/types'

export type { FileCardProps }

/** 按文件档位分发到对应的卡片组件 */
export default function FileCard(props: FileCardProps) {
  if (props.tier === 'large') return <LargeFileCard {...props} />
  if (props.tier === 'medium') return <MediumFileCard {...props} />
  return <SmallFileCard {...props} />
}
