import { useEffect, useRef, useState } from 'react'

const SAMPLE_MS = 2000
const IDLE_TICKS = 3

/** 固定时间窗采样累计字节，避免汇总刷新与完成事件聚合造成的瞬时速度尖峰 */
export function useTransferSpeed(transferred: number, active: boolean): number {
  const [speed, setSpeed] = useState(0)
  const bytesRef = useRef(transferred)
  bytesRef.current = transferred

  useEffect(() => {
    if (!active) {
      setSpeed(0)
      return
    }
    let idleTicks = 0
    let sample = { time: performance.now(), bytes: bytesRef.current }
    const timer = window.setInterval(() => {
      const now = performance.now()
      const bytes = bytesRef.current
      if (bytes > sample.bytes) {
        const elapsed = (now - sample.time) / 1000
        const averaged = (bytes - sample.bytes) / elapsed
        setSpeed((current) => (current > 0 ? current * 0.5 + averaged * 0.5 : averaged))
        idleTicks = 0
      } else {
        idleTicks += 1
        if (idleTicks >= IDLE_TICKS) setSpeed(0)
      }
      sample = { time: now, bytes }
    }, SAMPLE_MS)
    return () => window.clearInterval(timer)
  }, [active])

  return active ? speed : 0
}
