import { useCallback, useEffect, useRef, useState } from 'react'

const TOAST_DURATION = 3200

export function useToast() {
  const [toast, setToast] = useState<string | null>(null)
  const timer = useRef<number>(0)

  const showToast = useCallback((text: string) => {
    setToast(text)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(null), TOAST_DURATION)
  }, [])

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return { toast, showToast }
}
