import { Loader2 } from 'lucide-react'

/** 卡片操作中的全卡遮罩：删除 / 撤回期间覆盖整张卡片并阻止交互 */
export default function CardBusyOverlay({ active }: { active: boolean }) {
  if (!active) return null
  return (
    <div className="card-busy-overlay absolute inset-0 z-30 flex items-center justify-center rounded-[12px] bg-[color-mix(in_srgb,var(--panel)_72%,transparent)] text-primary backdrop-blur-[2px] cursor-progress" role="status" aria-busy="true">
      <Loader2 size={22} className="spin" />
    </div>
  )
}
