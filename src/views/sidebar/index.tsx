import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { ChevronDown, Star, Trash2 } from 'lucide-react'
import Avatar from '../../components/Avatar'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog'
import { IconRefresh, IconSearch, IconSettings } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { deviceCode } from '../../lib/device'
import type { Peer, SelfInfo } from '../../types'

const WIDTH_KEY = 'lanlink.sidebarWidth'

function inferPlatform(id: string): string {
  return /^\d{6,12}$/.test(id) ? 'android' : 'windows'
}

interface SidebarViewProps {
  self: SelfInfo
  onlineDevices: Peer[]
  offline: { id: string; name: string }[]
  activePeerId: string | null
  unread: Record<string, number>
  importantActive: boolean
  importantCount: number
  onOpen: (peerId: string) => void
  onOpenImportant: () => void
  onDropFiles: (peerId: string, paths: string[]) => void
  onDeleteOffline: (peerId: string) => void
  onRefresh: () => void
  onOpenSettings: () => void
}

export default function SidebarView({
  self,
  onlineDevices,
  offline,
  activePeerId,
  unread,
  importantActive,
  importantCount,
  onOpen,
  onOpenImportant,
  onDropFiles,
  onDeleteOffline,
  onRefresh,
  onOpenSettings,
}: SidebarViewProps) {
  const [keyword, setKeyword] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const [openSection, setOpenSection] = useState<'trusted' | 'online' | 'offline' | null>('online')
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(saved) && saved >= 240 ? Math.min(saved, 480) : 304
  })
  const widthRef = useRef(width)
  const drag = useRef<{ x: number; width: number } | null>(null)
  const stopDragRef = useRef<(() => void) | null>(null)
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

  const readDropPaths = (event: ReactDragEvent<HTMLDivElement>): string[] => {
    const raw = event.dataTransfer.getData('application/x-lanlink-files')
    if (raw) {
      try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string')
      } catch {
        // 忽略无效数据，回退到 text/plain
      }
    }
    const plain = event.dataTransfer.getData('text/plain')
    return plain ? [plain] : []
  }

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>, peerId: string) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDropTargetId(peerId)
  }

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>, peerId: string) => {
    event.preventDefault()
    setDropTargetId(null)
    const paths = readDropPaths(event)
    if (paths.length > 0) onDropFiles(peerId, paths)
  }

  const filteredOnlineDevices = useMemo(() => {
    const key = keyword.trim().toLowerCase()
    if (!key) return onlineDevices
    return onlineDevices.filter(
      (peer) =>
        peer.nickname.toLowerCase().includes(key) ||
        peer.ip.toLowerCase().includes(key) ||
        deviceCode(peer.id).toLowerCase().includes(key),
    )
  }, [onlineDevices, keyword])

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
        <Avatar name={self.nickname} size={48} status="online" platform="windows" />
        <div className="profile-main">
          <div className="profile-name" title={self.nickname}>{self.nickname}</div>
          <div className="profile-sub" title={`${self.ip}:${self.httpPort}`}>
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
          快捷入口
        </span>
      </div>

      <div className="peer-list important-entry-list">
        <div
          className={`peer-item important-entry ${importantActive ? 'active' : ''}`}
          role="button"
          tabIndex={0}
          aria-current={importantActive}
          onClick={onOpenImportant}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            onOpenImportant()
          }}
        >
          <span className="important-entry-icon">
            <Star size={22} fill={importantCount > 0 ? 'currentColor' : 'none'} />
          </span>
          <div className="peer-info">
            <div className="peer-name-row">
              <span className="peer-name">重要消息</span>
              {importantCount > 0 && <span className="peer-sub-text">({importantCount})</span>}
            </div>
            <div className="peer-sub">
              <span className="peer-sub-text">已标记的聊天消息</span>
            </div>
          </div>
        </div>
      </div>

      <div className="sidebar-mid">
        <section className={`device-section ${openSection === 'trusted' ? 'open' : ''}`}>
          <div className="section-head section-head-toggle">
            <button
              type="button"
              className="section-head-button"
              aria-expanded={openSection === 'trusted'}
              onClick={() => setOpenSection((current) => (current === 'trusted' ? null : 'trusted'))}
            >
              <ChevronDown size={14} className={openSection === 'trusted' ? 'open' : ''} />
              <span>信任设备 (0)</span>
            </button>
          </div>
          {openSection === 'trusted' && (
            <div className="peer-list device-list">
              <div className="list-hint">暂无信任设备</div>
            </div>
          )}
        </section>

        <section className={`device-section ${openSection === 'online' ? 'open' : ''}`}>
          <div className="section-head section-head-toggle">
            <button
              type="button"
              className="section-head-button"
              aria-expanded={openSection === 'online'}
              onClick={() => setOpenSection((current) => (current === 'online' ? null : 'online'))}
            >
              <ChevronDown size={14} className={openSection === 'online' ? 'open' : ''} />
              <span>在线设备 ({onlineDevices.length})</span>
            </button>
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
          {openSection === 'online' && (
            <div className="peer-list device-list online-list">
              {filteredOnlineDevices.map((peer) => {
                const count = unread[peer.id] ?? 0
                return (
                  <div
                    key={peer.id}
                    className={`peer-item ${activePeerId === peer.id ? 'active' : ''} ${dropTargetId === peer.id ? 'drop-target' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-current={activePeerId === peer.id}
                    onClick={() => onOpen(peer.id)}
                    onDoubleClick={() => onOpen(peer.id)}
                    onKeyDown={(event) => openPeerOnKeyDown(event, peer.id)}
                    onDragOver={(event) => handleDragOver(event, peer.id)}
                    onDragLeave={() => setDropTargetId((current) => (current === peer.id ? null : current))}
                    onDrop={(event) => handleDrop(event, peer.id)}
                  >
                    <Avatar
                      name={peer.nickname}
                      size={42}
                      status="online"
                      platform={peer.platform}
                    />
                    <div className="peer-info">
                      <div className="peer-name-row">
                        <span className="peer-name">{peer.nickname}</span>
                        {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                      </div>
                      <div className="peer-sub">
                        <span className="peer-sub-text">{peer.ip}:{peer.port}</span>
                      </div>
                      <div className="peer-code">
                        设备码 <code className="device-chip" title={peer.id}>{deviceCode(peer.id)}</code>
                      </div>
                    </div>
                  </div>
                )
              })}

              {filteredOnlineDevices.length === 0 && onlineDevices.length === 0 && (
                <div className="list-hint">暂无设备</div>
              )}
              {filteredOnlineDevices.length === 0 && onlineDevices.length > 0 && (
                <div className="list-hint">没有匹配的在线设备</div>
              )}
            </div>
          )}
        </section>

        {filteredOffline.length > 0 && (
          <section className={`device-section ${openSection === 'offline' ? 'open' : ''}`}>
            <div className="section-head section-head-toggle">
              <button
                type="button"
                className="section-head-button"
                aria-expanded={openSection === 'offline'}
                onClick={() => setOpenSection((current) => (current === 'offline' ? null : 'offline'))}
              >
                <ChevronDown size={14} className={openSection === 'offline' ? 'open' : ''} />
                <span>离线设备 ({filteredOffline.length})</span>
              </button>
            </div>
            {openSection === 'offline' && (
              <div className="peer-list device-list offline-list">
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
                      <Avatar
                        name={item.name}
                        size={42}
                        status="offline"
                        platform={inferPlatform(item.id)}
                      />
                      <div className="peer-info">
                        <div className="peer-name-row">
                          <span className="peer-name">{item.name}</span>
                          {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                        </div>
                        <div className="peer-sub">
                          <span className="offline-dot" />
                          <span className="peer-sub-text">离线会话</span>
                        </div>
                        <div className="peer-code">
                          设备码 <code className="device-chip" title={item.id}>{deviceCode(item.id)}</code>
                        </div>
                      </div>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="offline-delete-btn"
                            aria-label={`删除与 ${item.name} 的离线会话`}
                            onClick={(event) => {
                              event.stopPropagation()
                              setDeleteTarget(item)
                            }}
                            onDoubleClick={(event) => event.stopPropagation()}
                            onKeyDown={(event) => event.stopPropagation()}
                          >
                            <Trash2 size={15} />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>删除会话</TooltipContent>
                      </Tooltip>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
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
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>设置</TooltipContent>
        </Tooltip>
      </div>

      {deleteTarget && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>删除离线会话？</AlertDialogTitle>
              <AlertDialogDescription>
                将删除本机与「{deleteTarget.name}」的全部聊天记录，已接收文件不受影响。此操作不可恢复。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={() => onDeleteOffline(deleteTarget.id)}>
                删除
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </aside>
  )
}
