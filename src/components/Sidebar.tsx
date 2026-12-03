import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import Avatar from './Avatar'
import { IconRefresh, IconSearch, IconSettings } from './Icons'
import { Button } from './ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { deviceCode } from '../lib/device'
import type { Peer, SelfInfo } from '../types'

const WIDTH_KEY = 'lanlink.sidebarWidth'

interface SidebarProps {
  self: SelfInfo
  peers: Peer[]
  offline: { id: string; name: string }[]
  activePeerId: string | null
  unread: Record<string, number>
  onOpen: (peerId: string) => void
  onRefresh: () => void
  onOpenSettings: () => void
}

export default function Sidebar({
  self,
  peers,
  offline,
  activePeerId,
  unread,
  onOpen,
  onRefresh,
  onOpenSettings,
}: SidebarProps) {
  const [keyword, setKeyword] = useState('')
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(saved) && saved >= 240 ? Math.min(saved, 480) : 304
  })
  const widthRef = useRef(width)
  const drag = useRef<{ x: number; width: number } | null>(null)
  const stopDragRef = useRef<(() => void) | null>(null)
  const folderName = self.downloadDir.split(/[\\/]/).filter(Boolean).pop() || '接收目录'
  const myCode = deviceCode(self.id)

  useEffect(() => () => stopDragRef.current?.(), [])

  const beginResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    drag.current = { x: event.clientX, width: widthRef.current }
    document.body.classList.add('sidebar-resizing')

    const move = (nativeEvent: PointerEvent) => {
      if (!drag.current) return
      const next = Math.max(
        240,
        Math.min(480, drag.current.width + nativeEvent.clientX - drag.current.x),
      )
      widthRef.current = next
      setWidth(next)
    }
    const stop = () => {
      if (!drag.current) return
      drag.current = null
      document.body.classList.remove('sidebar-resizing')
      localStorage.setItem(WIDTH_KEY, String(Math.round(widthRef.current)))
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      stopDragRef.current = null
    }
    stopDragRef.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }

  const openPeerOnKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, peerId: string) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onOpen(peerId)
  }

  const filteredPeers = useMemo(() => {
    const key = keyword.trim().toLowerCase()
    if (!key) return peers
    return peers.filter(
      (peer) =>
        peer.nickname.toLowerCase().includes(key) ||
        peer.ip.toLowerCase().includes(key) ||
        deviceCode(peer.id).toLowerCase().includes(key),
    )
  }, [peers, keyword])

  const filteredOffline = useMemo(() => {
    const key = keyword.trim().toLowerCase()
    if (!key) return offline
    return offline.filter(
      (item) =>
        item.name.toLowerCase().includes(key) ||
        item.id.toLowerCase().includes(key) ||
        deviceCode(item.id).toLowerCase().includes(key),
    )
  }, [offline, keyword])

  return (
    <aside className="sidebar" style={{ width }}>
      <div
        className="sidebar-resizer"
        title="拖动调整侧边栏宽度"
        onPointerDown={beginResize}
      />
      <div className="profile">
        <Avatar name={self.nickname} size={48} status="online" />
        <div className="profile-main">
          <div className="profile-name" title={self.nickname}>{self.nickname}</div>
          <div className="profile-sub" title={`${self.ip}:${self.httpPort}`}>
            <span className="online-dot" />
            <span className="profile-sub-text">在线 · {self.ip}:{self.httpPort}</span>
          </div>
          <div className="profile-code">
            <span className="profile-code-label">设备码</span>
            <code className="device-chip" title={self.id}>{myCode}</code>
          </div>
        </div>
      </div>

      <div className="search-box">
        <IconSearch size={15} />
        <input
          value={keyword}
          placeholder="搜索昵称、设备码或 IP"
          onChange={(event) => setKeyword(event.target.value)}
        />
      </div>

      <div className="section-head">
        <span>
          在线设备 <em>{peers.length}</em>
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="mini-btn"
              aria-label="重新扫描"
              onClick={onRefresh}
            >
              <IconRefresh size={14} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>重新扫描</TooltipContent>
        </Tooltip>
      </div>

      <div className="peer-list">
        {filteredPeers.map((peer) => {
          const count = unread[peer.id] ?? 0
          return (
            <div
              key={peer.id}
              className={`peer-item ${activePeerId === peer.id ? 'active' : ''}`}
              role="button"
              tabIndex={0}
              aria-current={activePeerId === peer.id}
              onClick={() => onOpen(peer.id)}
              onDoubleClick={() => onOpen(peer.id)}
              onKeyDown={(event) => openPeerOnKeyDown(event, peer.id)}
            >
              <Avatar name={peer.nickname} size={42} status="online" />
              <div className="peer-info">
                <div className="peer-name-row">
                  <span className="peer-name">{peer.nickname}</span>
                  {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                </div>
                <div className="peer-sub">
                  <span className="online-dot" />
                  <span className="peer-sub-text">{peer.ip}:{peer.port}</span>
                </div>
                <div className="peer-code">
                  设备码 <code className="device-chip" title={peer.id}>{deviceCode(peer.id)}</code>
                </div>
              </div>
            </div>
          )
        })}

        {filteredPeers.length === 0 && peers.length === 0 && (
          <div className="list-hint">暂无设备</div>
        )}
        {filteredPeers.length === 0 && peers.length > 0 && (
          <div className="list-hint">没有匹配的在线设备</div>
        )}

        {filteredOffline.length > 0 && (
          <>
            <div className="section-sub">离线会话</div>
            {filteredOffline.map((item) => {
              const count = unread[item.id] ?? 0
              return (
                <div
                  key={item.id}
                  className={`peer-item offline ${activePeerId === item.id ? 'active' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-current={activePeerId === item.id}
                  onClick={() => onOpen(item.id)}
                  onDoubleClick={() => onOpen(item.id)}
                  onKeyDown={(event) => openPeerOnKeyDown(event, item.id)}
                >
                  <Avatar name={item.name} size={42} status="offline" />
                  <div className="peer-info">
                    <div className="peer-name-row">
                      <span className="peer-name">{item.name}</span>
                      {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                    </div>
                    <div className="peer-sub">
                      离线 · <code className="device-chip" title={item.id}>{deviceCode(item.id)}</code>
                    </div>
                  </div>
                </div>
              )
            })}
          </>
        )}
      </div>

      <div className="sidebar-footer">
        <Tooltip>
          <TooltipTrigger asChild>
            <button className="sidebar-settings" aria-label="打开设置" onClick={onOpenSettings}>
              <span className="sidebar-settings-icon">
                <IconSettings size={18} />
              </span>
              <span className="sidebar-settings-text">
                <span className="sidebar-settings-title">设置</span>
                <span className="sidebar-settings-sub">{folderName}</span>
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>设置</TooltipContent>
        </Tooltip>
      </div>
    </aside>
  )
}
