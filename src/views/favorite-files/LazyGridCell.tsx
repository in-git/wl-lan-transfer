import { useEffect, useRef, useState, type ReactNode } from 'react'

/** 收藏文件网格按需渲染：卡片进入视口附近才真正挂载，避免一次性渲染大量预览 */
export default function LazyGridCell({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(false)

  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setActive(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setActive(true)
        observer.disconnect()
      },
      { rootMargin: '600px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={ref} className={`important-file-grid-cell${className ? ` ${className}` : ''}`}>
      {active ? children : null}
    </div>
  )
}
