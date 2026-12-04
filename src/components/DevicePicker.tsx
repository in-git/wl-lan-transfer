import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import Avatar from './Avatar'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { deviceCode } from '../lib/device'
import type { Peer } from '../types'

export interface DevicePickerOptions {
  title?: string
  description?: string
  /** 当前所在会话的设备 id，仅用于列表中标记「当前」，不会被过滤 */
  currentPeerId?: string
}

interface DevicePickerRequest {
  options: DevicePickerOptions
  resolve: (peerId: string | null) => void
}

interface DevicePickerContextValue {
  pickDevice: (options?: DevicePickerOptions) => Promise<string | null>
}

const DevicePickerContext = createContext<DevicePickerContextValue | null>(null)

export function useDevicePicker(): DevicePickerContextValue {
  const context = useContext(DevicePickerContext)
  if (!context) throw new Error('useDevicePicker 必须在 DevicePickerProvider 内使用')
  return context
}

interface DevicePickerProviderProps {
  peers: Peer[]
  children: ReactNode
}

/** 全局设备选择器：任意位置通过 useDevicePicker 唤起，返回所选设备 id */
export function DevicePickerProvider({ peers, children }: DevicePickerProviderProps) {
  const [request, setRequest] = useState<DevicePickerRequest | null>(null)
  const requestRef = useRef<DevicePickerRequest | null>(null)

  const pickDevice = useCallback((options: DevicePickerOptions = {}) => {
    return new Promise<string | null>((resolve) => {
      // 同一时间只保留一个选择请求，旧请求直接取消
      requestRef.current?.resolve(null)
      const next = { options, resolve }
      requestRef.current = next
      setRequest(next)
    })
  }, [])

  const settle = useCallback((peerId: string | null) => {
    const current = requestRef.current
    requestRef.current = null
    setRequest(null)
    current?.resolve(peerId)
  }, [])

  const value = useMemo(() => ({ pickDevice }), [pickDevice])

  const targets = request ? peers : []

  return (
    <DevicePickerContext.Provider value={value}>
      {children}
      <Dialog
        open={Boolean(request)}
        onOpenChange={(next) => {
          if (!next) settle(null)
        }}
      >
        <DialogContent className="device-picker-dialog">
          <DialogHeader>
            <DialogTitle>{request?.options.title ?? '发送到设备'}</DialogTitle>
            <DialogDescription>
              {request?.options.description ?? '选择一台在线设备接收这条消息'}
            </DialogDescription>
          </DialogHeader>
          <div className="peer-list device-picker-list">
            {targets.map((peer) => (
              <div
                key={peer.id}
                className="peer-item"
                role="button"
                tabIndex={0}
                onClick={() => settle(peer.id)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  settle(peer.id)
                }}
              >
                <Avatar name={peer.nickname} size={40} status="online" platform={peer.platform} />
                <div className="peer-info">
                  <div className="peer-name-row">
                    <span className="peer-name">{peer.nickname}</span>
                    {request?.options.currentPeerId === peer.id && (
                      <span className="device-picker-tag">当前</span>
                    )}
                  </div>
                  <div className="peer-sub">
                    <span className="peer-sub-text">{peer.ip}:{peer.port}</span>
                  </div>
                  <div className="peer-code">
                    设备码 <code className="device-chip" title={peer.id}>{deviceCode(peer.id)}</code>
                  </div>
                </div>
              </div>
            ))}
            {targets.length === 0 && (
              <div className="list-hint">暂未发现在线设备，请确认另一台设备已开启并处于同一局域网</div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </DevicePickerContext.Provider>
  )
}
