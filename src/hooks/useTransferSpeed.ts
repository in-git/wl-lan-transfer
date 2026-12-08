import { useEffect, useRef, useState } from 'react'

/** 根据进度增量估算传输速度，做平滑处理 */
export function useTransferSpeed(transferred: number, active: boolean): number {
  const [speed, setSpeed] = useState(0)
  const sampleRef = useRef<{ time: number; bytes: number } | null>(null)

  useEffect(() => {
    if (!active) {
      sampleRef.current = null
      setSpeed(0)
      return
    }
    const now = performance.now()
    const prev = sampleRef.current
    sampleRef.current = { time: now, bytes: transferred }
    if (!prev || transferred <= prev.bytes) return
    const elapsed = (now - prev.time) / 1000
    if (elapsed <= 0) return
    const instant = (transferred - prev.bytes) / elapsed
    setSpeed((current) => (current > 0 ? current * 0.6 + instant * 0.4 : instant))
  }, [transferred, active])

  // 长时间没有新进度时把速度降为 0，避免展示过期数据
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      const sample = sampleRef.current
      if (sample && performance.now() - sample.time > 2500) setSpeed(0)
    }, 500)
    return () => window.clearInterval(timer)
  }, [active])

  return active ? speed : 0
}
