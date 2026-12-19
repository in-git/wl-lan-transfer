import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Camera, MessageSquare, Star, Trash2 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { IconSettings } from '../../components/Icons'
import { deviceCode } from '../../lib/device'
import { useT } from '../../i18n'
import type { Peer, SelfInfo, ShadowPeer, TrustedPeer } from '../../types'
import DeviceSections, { type DeviceSection, type StrangerDevice } from './DeviceSections'
import { AliasDialog, DeleteDeviceDialog } from './dialogs'
import { EntryIcon } from './TrustBadge'
import ProfileCard from './ProfileCard'
import SearchBox from './SearchBox'

const WIDTH_KEY = 'lanlink.sidebarWidth'
const DEVICE_ORDER_KEY = 'lanlink.deviceOrder'

/** 读取本机保存的设备排序 */
function loadDeviceOrder(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(DEVICE_ORDER_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

interface SidebarViewProps {
  self: SelfInfo
  onlineDevices: Peer[]
  trustedPeers: TrustedPeer[]
  /** 影分身：虚拟设备，消息仅存本地 */
  shadowPeers: ShadowPeer[]
  onCreateShadow: () => void
  onDeleteShadow: (peerId: string, deleteFolder?: boolean) => void
  onReorderShadow: (fromId: string, toId: string) => void
  onToggleShadowPin: (peerId: string) => void
  offline: { id: string; name: string }[]
  activePeerId: string | null
  externalDragPeerId?: string | null
  /** 拖拽文件悬停的设备分区 */
  externalDragSection?: string | null
  /** 拖拽文件是否仍停留在侧边栏内 */
  externalDragOverSidebar?: boolean
  unread: Record<string, number>
  /** 正在与本机传输文件的设备 ID */
  transferringPeerIds: string[]
  /** 远程控制会话双方：本机被遥控或本机遥控对方的设备 ID */
  remoteControlPeerIds: string[]
  favoriteMode: 'files' | 'messages' | null
  favoriteFileCount: number
  favoriteMessageCount: number
  /** 回收站面板是否打开 */
  trashOpen: boolean
  trashCount: number
  /** 本机设备别名，仅影响显示 */
  aliases: Record<string, string>
  onOpen: (peerId: string) => void
  onOpenFavoriteFiles: () => void
  onOpenFavoriteMessages: () => void
  onOpenTrash: () => void
  onDropFiles: (peerId: string, paths: string[]) => void
  onSetTrust: (peerId: string, nickname: string, level: number) => void
  onSetAlias: (peerId: string, alias: string) => void
  onStartAbsoluteTrust: (peerId: string, nickname: string) => void
  onOpenSharedFiles: (peerId: string) => void
  onDeleteOffline: (peerId: string, deleteFolder: boolean) => void
  onRefresh: () => void
  onOpenSettings: () => void
  onTakeScreenshot: () => void
}

export default function SidebarView({
  self,
  onlineDevices,
  trustedPeers,
  shadowPeers,
  onCreateShadow,
  onDeleteShadow,
  onReorderShadow,
  onToggleShadowPin,
  offline,
  activePeerId,
  externalDragPeerId,
  externalDragSection,
  externalDragOverSidebar,
  unread,
  transferringPeerIds,
  remoteControlPeerIds,
  favoriteMode,
  favoriteFileCount,
  favoriteMessageCount,
  trashOpen,
  trashCount,
  aliases,
  onOpen,
  onOpenFavoriteFiles,
  onOpenFavoriteMessages,
  onOpenTrash,
  onDropFiles,
  onSetTrust,
  onSetAlias,
  onStartAbsoluteTrust,
  onOpenSharedFiles,
  onDeleteOffline,
  onRefresh,
  onOpenSettings,
  onTakeScreenshot,
}: SidebarViewProps) {
  const t = useT()
  const [keyword, setKeyword] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string
    name: string
    level: number
    /** 影分身删除走同一确认弹窗，但没有文件夹与信任关系 */
    shadow?: boolean
  } | null>(null)
  const [aliasTarget, setAliasTarget] = useState<{ id: string; name: string } | null>(null)
  const [deviceOrder, setDeviceOrder] = useState<string[]>(loadDeviceOrder)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const [openSection, setOpenSection] = useState<DeviceSection | null>('stranger')
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(saved) && saved >= 240 ? Math.min(saved, 480) : 304
  })
  const widthRef = useRef(width)
  const drag = useRef<{ x: number; width: number } | null>(null)
  const stopDragRef = useRef<(() => void) | null>(null)
  const prevShadowCount = useRef(shadowPeers.length)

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

  // 新增影分身时自动展开影分身分组
  useEffect(() => {
    if (shadowPeers.length > prevShadowCount.current) setOpenSection('shadow')
    prevShadowCount.current = shadowPeers.length
  }, [shadowPeers.length])

  /**
   * 等右键 / 更多菜单完全关闭后再打开确认框。
   * 菜单与模态框同时挂载时，Radix 菜单可能把 body 的 pointer-events 留在 none，导致界面点不动。
   */
  const openDeleteTarget = (target: {
    id: string
    name: string
    level: number
    shadow?: boolean
  }) => {
    window.setTimeout(() => setDeleteTarget(target), 0)
  }

  /** 拖拽文件悬停分区时自动展开，移出侧边栏后恢复原状 */
  const dragRestoreSection = useRef<DeviceSection | null | undefined>(undefined)
  useEffect(() => {
    if (externalDragSection) {
      const target = externalDragSection as DeviceSection
      if (dragRestoreSection.current === undefined) dragRestoreSection.current = openSection
      if (openSection !== target) setOpenSection(target)
      return
    }
    if (externalDragOverSidebar) return
    if (dragRestoreSection.current === undefined) return
    const restore = dragRestoreSection.current
    dragRestoreSection.current = undefined
    setOpenSection(restore)
  }, [externalDragSection, externalDragOverSidebar, openSection])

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

  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>, peerId: string) => {
    const next = event.relatedTarget as Node | null
    if (next && event.currentTarget.contains(next)) return
    setDropTargetId((current) => (current === peerId ? null : current))
  }

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>, peerId: string) => {
    event.preventDefault()
    setDropTargetId(null)
    const paths = readDropPaths(event)
    if (paths.length > 0) onDropFiles(peerId, paths)
  }

  const trustedIds = useMemo(
    () => new Set(trustedPeers.map((peer) => peer.id)),
    [trustedPeers],
  )

  const transferringIds = useMemo(
    () => new Set(transferringPeerIds),
    [transferringPeerIds],
  )

  const remoteControlIds = useMemo(
    () => new Set(remoteControlPeerIds),
    [remoteControlPeerIds],
  )

  const trustLevelOf = (peerId: string) =>
    trustedPeers.find((peer) => peer.id === peerId)?.level ?? 0

  /**
   * 与删除确认框同理：等右键 / 更多菜单完全关闭后再打开弹窗。
   * 菜单与模态框同时挂载时，Radix 菜单可能把 body 的 pointer-events 留在 none，导致界面点不动。
   */
  const openAliasEditor = (peerId: string, name: string) => {
    window.setTimeout(() => setAliasTarget({ id: peerId, name }), 0)
  }

  const filteredOnlineDevices = useMemo(() => {
    const available = onlineDevices.filter((peer) => !trustedIds.has(peer.id))
    const key = keyword.trim().toLowerCase()
    if (!key) return available
    return available.filter(
      (peer) =>
        peer.nickname.toLowerCase().includes(key) ||
        peer.ip.toLowerCase().includes(key) ||
        deviceCode(peer.id).toLowerCase().includes(key),
    )
  }, [onlineDevices, keyword, trustedIds])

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

  const filteredTrusted = useMemo(() => {
    const key = keyword.trim().toLowerCase()
    const list = key
      ? trustedPeers.filter(
          (peer) =>
            peer.nickname.toLowerCase().includes(key) ||
            peer.id.toLowerCase().includes(key) ||
            deviceCode(peer.id).toLowerCase().includes(key),
        )
      : trustedPeers
    return [...list].sort((a, b) => b.level - a.level)
  }, [trustedPeers, keyword])

  /** 按本机保存的顺序排序设备，未记录顺序的设备保持原有相对顺序 */
  const sortByDeviceOrder = <T extends { id: string }>(items: T[]): T[] => {
    if (deviceOrder.length === 0) return items
    const rank = new Map(deviceOrder.map((id, index) => [id, index]))
    return [...items].sort(
      (a, b) =>
        (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    )
  }

  /** 信任设备：在线在前，离线始终排在最后 */
  const orderedTrusted = useMemo(
    () =>
      sortByDeviceOrder(filteredTrusted).sort(
        (a, b) =>
          Number(onlineDevices.some((peer) => peer.id === b.id)) -
          Number(onlineDevices.some((peer) => peer.id === a.id)),
      ),
    [filteredTrusted, onlineDevices, deviceOrder],
  )

  const trustedOnlineCount = orderedTrusted.filter((item) =>
    onlineDevices.some((peer) => peer.id === item.id),
  ).length
  const trustedUnreadCount = orderedTrusted.reduce(
    (total, item) => total + (unread[item.id] ?? 0),
    0,
  )

  /** 陌生设备：未设信任的在线与离线设备，在线在前、离线在后 */
  const strangerDevices = useMemo<StrangerDevice[]>(() => {
    const online: StrangerDevice[] = filteredOnlineDevices.map((peer) => ({
      id: peer.id,
      name: peer.nickname,
      online: true,
      ip: peer.ip,
      port: peer.port,
      platform: peer.platform,
    }))
    const offline: StrangerDevice[] = filteredOffline
      .filter((item) => !trustedIds.has(item.id))
      .map((item) => ({ id: item.id, name: item.name, online: false }))
    return [...online, ...offline]
  }, [filteredOnlineDevices, filteredOffline, trustedIds])

  /** 置顶的分身排在最前，其余保持手动顺序 */
  const orderedShadowPeers = useMemo(
    () => [
      ...shadowPeers.filter((item) => item.pinned),
      ...shadowPeers.filter((item) => !item.pinned),
    ],
    [shadowPeers],
  )

  const orderedStrangerDevices = sortByDeviceOrder(strangerDevices).sort(
    (a, b) => Number(b.online) - Number(a.online),
  )

  /** 拖拽排序过程中屏蔽行的点击跳转 */
  const reorderDragging = useRef(false)
  const beginReorder = () => {
    reorderDragging.current = true
  }
  const endReorder = () => {
    window.setTimeout(() => {
      reorderDragging.current = false
    }, 0)
  }
  const openPeer = (id: string) => {
    if (!reorderDragging.current) onOpen(id)
  }

  /** 设备列表拖拽排序：保存当前列表顺序，其余设备保持原有相对顺序 */
  const handleDeviceReorder = (ids: string[]) => {
    setDeviceOrder((prev) => {
      const next = [...ids, ...prev.filter((id) => !ids.includes(id))]
      localStorage.setItem(DEVICE_ORDER_KEY, JSON.stringify(next))
      return next
    })
  }

  /** 影分身拖拽排序：换算成相邻目标项交给原有排序逻辑 */
  const handleShadowReorder = (ids: string[]) => {
    const prevIds = orderedShadowPeers.map((item) => item.id)
    const from = prevIds.findIndex((id, index) => id !== ids[index])
    if (from < 0) return
    const movedId = prevIds[from]
    const to = ids.indexOf(movedId)
    const targetId = to < from ? ids[to + 1] : ids[to - 1]
    if (targetId) onReorderShadow(movedId, targetId)
  }

  return (
    <aside className="sidebar" style={{ width }}>
      <div
        className="sidebar-resizer"
        title={t('sidebar.resizeHint')}
        onPointerDown={beginResize}
      />
      <ProfileCard self={self} />

      <SearchBox
        keyword={keyword}
        onKeywordChange={setKeyword}
        activePeerId={activePeerId}
        onlineDevices={onlineDevices}
        trustedPeers={trustedPeers}
        orderedShadowPeers={orderedShadowPeers}
        offline={offline}
        aliases={aliases}
        onSelectResult={(result) => {
          setOpenSection(result.section)
          onOpen(result.id)
        }}
      />

      <div className="section-head">
        <span>{t('sidebar.quickEntries')}</span>
      </div>

      <div className="peer-list important-entry-list">
        <div
          className={`peer-item important-entry entry-files ${favoriteMode === 'files' ? 'active' : ''}`}
          role="button"
          tabIndex={0}
          aria-current={favoriteMode === 'files'}
          onClick={onOpenFavoriteFiles}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            onOpenFavoriteFiles()
          }}
        >
          <EntryIcon tone="favorite">
            <Star size={22} fill={favoriteFileCount > 0 ? 'currentColor' : 'none'} />
          </EntryIcon>
          <div className="peer-info">
            <div className="peer-name-row">
              <span className="peer-name">{t('sidebar.favoriteFiles')}</span>
              {favoriteFileCount > 0 && (
                <span className="peer-sub-text">({favoriteFileCount})</span>
              )}
            </div>
          </div>
        </div>

        <div
          className={`peer-item important-entry entry-messages ${favoriteMode === 'messages' ? 'active' : ''}`}
          role="button"
          tabIndex={0}
          aria-current={favoriteMode === 'messages'}
          onClick={onOpenFavoriteMessages}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            onOpenFavoriteMessages()
          }}
        >
          <EntryIcon tone="favorite">
            <MessageSquare
              size={20}
              fill={favoriteMessageCount > 0 ? 'currentColor' : 'none'}
            />
          </EntryIcon>
          <div className="peer-info">
            <div className="peer-name-row">
              <span className="peer-name">{t('sidebar.favoriteMessages')}</span>
              {favoriteMessageCount > 0 && (
                <span className="peer-sub-text">({favoriteMessageCount})</span>
              )}
            </div>
          </div>
        </div>

        <div
          className={`peer-item important-entry entry-trash ${trashOpen ? 'active' : ''}`}
          role="button"
          tabIndex={0}
          aria-current={trashOpen}
          onClick={onOpenTrash}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            onOpenTrash()
          }}
        >
          <EntryIcon tone="favorite">
            <Trash2 size={20} />
          </EntryIcon>
          <div className="peer-info">
            <div className="peer-name-row">
              <span className="peer-name">{t('sidebar.trash')}</span>
              {trashCount > 0 && <span className="peer-sub-text">({trashCount})</span>}
            </div>
          </div>
        </div>
      </div>

      <div className="sidebar-mid">
        <DeviceSections
          openSection={openSection}
          setOpenSection={setOpenSection}
          onlineDevices={onlineDevices}
          unread={unread}
          aliases={aliases}
          activePeerId={activePeerId}
          externalDragPeerId={externalDragPeerId}
          dropTargetId={dropTargetId}
          transferringIds={transferringIds}
          remoteControlIds={remoteControlIds}
          orderedShadowPeers={orderedShadowPeers}
          orderedTrusted={orderedTrusted}
          orderedStrangerDevices={orderedStrangerDevices}
          trustedOnlineCount={trustedOnlineCount}
          trustedUnreadCount={trustedUnreadCount}
          trustLevelOf={trustLevelOf}
          openPeer={openPeer}
          openPeerOnKeyDown={openPeerOnKeyDown}
          beginReorder={beginReorder}
          endReorder={endReorder}
          handleDragOver={handleDragOver}
          handleDragLeave={handleDragLeave}
          handleDrop={handleDrop}
          handleDeviceReorder={handleDeviceReorder}
          handleShadowReorder={handleShadowReorder}
          onCreateShadow={onCreateShadow}
          onRefresh={onRefresh}
          onToggleShadowPin={onToggleShadowPin}
          openAliasEditor={openAliasEditor}
          onStartAbsoluteTrust={onStartAbsoluteTrust}
          onSetTrust={onSetTrust}
          onOpenSharedFiles={onOpenSharedFiles}
          openDeleteTarget={openDeleteTarget}
        />
      </div>

      <div className="sidebar-footer">
        <div className="sidebar-footer-actions">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="sidebar-icon-btn"
                aria-label={t('sidebar.openSettings')}
                onClick={onOpenSettings}
              >
                <IconSettings size={18} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('sidebar.settings')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="sidebar-icon-btn"
                aria-label={t('chat.screenshot')}
                onClick={onTakeScreenshot}
              >
                <Camera size={18} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('chat.screenshot')}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {deleteTarget && (
        <DeleteDeviceDialog
          target={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleteShadow={onDeleteShadow}
          onSetTrust={onSetTrust}
          onDeleteOffline={onDeleteOffline}
        />
      )}

      {aliasTarget && (
        <AliasDialog
          target={aliasTarget}
          initialValue={aliases[aliasTarget.id] ?? ''}
          onSave={(peerId, alias) => {
            onSetAlias(peerId, alias)
            setAliasTarget(null)
          }}
          onClose={() => setAliasTarget(null)}
        />
      )}
    </aside>
  )
}
