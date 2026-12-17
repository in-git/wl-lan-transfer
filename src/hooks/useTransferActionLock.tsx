import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

interface TransferActionLockValue {
  /** 是否有传输操作进行中：进行中时所有受控按钮都禁用 */
  busy: boolean
  /** 当前进行中的操作 key，供对应按钮绑定 loading */
  pending: string | null
  /**
   * 串行执行一个操作：已有操作在进行时直接忽略，避免重复点击与并发冲突。
   * 无论成功失败都会在结束时解锁，操作内部各自负责错误提示。
   */
  run: (key: string, action: () => void | Promise<void>) => Promise<void>
}

const TransferActionLockContext = createContext<TransferActionLockValue | null>(null)

export function useTransferActionLock(): TransferActionLockValue {
  const context = useContext(TransferActionLockContext)
  if (!context) {
    throw new Error('useTransferActionLock must be used within TransferActionLockProvider')
  }
  return context
}

/** 批量传输操作的全局互斥锁：一次只允许一个操作执行，执行期间所有相关按钮禁用 */
export function TransferActionLockProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<string | null>(null)
  // state 更新是异步的，用 ref 做同步互斥，防止同一帧内多次点击同时进入
  const busyRef = useRef(false)

  const run = useCallback(async (key: string, action: () => void | Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setPending(key)
    try {
      await action()
    } catch {
      // 各操作内部已做错误提示，这里只保证解锁
    } finally {
      busyRef.current = false
      setPending(null)
    }
  }, [])

  const value = useMemo<TransferActionLockValue>(
    () => ({ busy: pending !== null, pending, run }),
    [pending, run],
  )

  return (
    <TransferActionLockContext.Provider value={value}>
      {children}
    </TransferActionLockContext.Provider>
  )
}
