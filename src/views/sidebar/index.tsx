import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { ChevronDown, MessageSquare, Monitor, PencilLine, Pin, PinOff, Plus, ShieldCheck, ShieldOff, Star, Trash2 } from 'lucide-react'
import { MotionConfig, Reorder } from 'framer-motion'
import Avatar from '../../components/Avatar'
import { PeerTransferAnimation } from '../../components/animations'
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { IconRefresh, IconSearch, IconSettings } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { deviceCode } from '../../lib/device'
import { useT } from '../../i18n'
import type { Peer, SelfInfo, ShadowPeer, TrustedPeer } from '../../types'

/** 侧边栏设备所属分区 */
type DeviceSection = 'shadow' | 'trusted' | 'online' | 'offline'

interface SearchResult {
  id: string
  name: string
  detail: string
  section: DeviceSection
}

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

function inferPlatform(id: string): string {
  return /^\d{6,12}$/.test(id) ? 'android' : 'windows'
}

interface SidebarViewProps {
  self: SelfInfo
  onlineDevices: Peer[]
  trustedPeers: TrustedPeer[]
  /** 影分身：虚拟设备，消息仅存本地 */
  shadowPeers: ShadowPeer[]
  onCreateShadow: () => void
  onDeleteShadow: (peerId: string) => void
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
  favoriteMode: 'files' | 'messages' | null
  favoriteFileCount: number
  favoriteMessageCount: number
  /** 本机设备别名，仅影响显示 */
  aliases: Record<string, string>
  onOpen: (peerId: string) => void
  onOpenFavoriteFiles: () => void
  onOpenFavoriteMessages: () => void
  onDropFiles: (peerId: string, paths: string[]) => void
  onSetTrust: (peerId: string, nickname: string, level: number) => void
  onSetAlias: (peerId: string, alias: string) => void
  onStartAbsoluteTrust: (peerId: string, nickname: string) => void
  onDeleteOffline: (peerId: string) => void
  onRefresh: () => void
  onOpenSettings: () => void
}

/**
 * 信任徽标分三个层级：
 * - 绝对信任（level 2）：双盾
 * - 普通信任（level 1）：单盾
 * - 陌生设备（level 0）：无盾
 */
function TrustBadge({ level }: { level: number }) {
  const t = useT()
  const absolute = level >= 2
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={`trust-shield level-${absolute ? 2 : 1}`}
          aria-label={absolute ? t('sidebar.trustAbsolute') : t('sidebar.trustNormal')}
        >
          {absolute ? (
            <>
              <ShieldCheck size={13} strokeWidth={2.2} />
              <ShieldCheck size={13} strokeWidth={2.2} />
            </>
          ) : (
            <ShieldCheck size={13} strokeWidth={2.2} />
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>{absolute ? t('sidebar.trustAbsolute') : t('sidebar.trustNormal')}</TooltipContent>
    </Tooltip>
  )
}

/** 侧边栏入口图标容器：收藏消息与影分身共用 */
function EntryIcon({ tone, children }: { tone: 'favorite' | 'shadow'; children: ReactNode }) {
  return (
    <span className={tone === 'favorite' ? 'important-entry-icon' : 'shadow-avatar'}>
      {children}
    </span>
  )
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
  favoriteMode,
  favoriteFileCount,
  favoriteMessageCount,
  aliases,
  onOpen,
  onOpenFavoriteFiles,
  onOpenFavoriteMessages,
  onDropFiles,
  onSetTrust,
  onSetAlias,
  onStartAbsoluteTrust,
  onDeleteOffline,
  onRefresh,
  onOpenSettings,
}: SidebarViewProps) {
  const t = useT()
  const [keyword, setKeyword] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null)
  const [aliasTarget, setAliasTarget] = useState<{ id: string; name: string } | null>(null)
  const [aliasValue, setAliasValue] = useState('')
  const [deviceOrder, setDeviceOrder] = useState<string[]>(loadDeviceOrder)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const [openSection, setOpenSection] = useState<DeviceSection | null>('online')
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(saved) && saved >= 240 ? Math.min(saved, 480) : 304
  })
  const widthRef = useRef(width)
  const drag = useRef<{ x: number; width: number } | null>(null)
  const stopDragRef = useRef<(() => void) | null>(null)
  const myCode = deviceCode(self.id)

  useEffect(() => () => stopDragRef.current?.(), [])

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

  const trustLevelOf = (peerId: string) =>
    trustedPeers.find((peer) => peer.id === peerId)?.level ?? 0

  const openAliasEditor = (peerId: string, name: string) => {
    setAliasTarget({ id: peerId, name })
    setAliasValue(aliases[peerId] ?? '')
  }

  const submitAlias = () => {
    if (!aliasTarget) return
    onSetAlias(aliasTarget.id, aliasValue)
    setAliasTarget(null)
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

  /** 信任设备中当前在线的部分 */
  const onlineTrusted = useMemo(
    () => filteredTrusted.filter((item) => onlineDevices.some((peer) => peer.id === item.id)),
    [filteredTrusted, onlineDevices],
  )

  /** 在线设备是否已全部归入信任设备 */
  const allOnlineTrusted = useMemo(
    () => onlineDevices.length > 0 && onlineDevices.every((peer) => trustedIds.has(peer.id)),
    [onlineDevices, trustedIds],
  )

  /** 离线列表需要并入当前离线的信任设备 */
  const offlineDevices = useMemo(() => {
    const known = new Set(filteredOffline.map((item) => item.id))
    const trustedOffline = filteredTrusted
      .filter(
        (item) => !onlineDevices.some((peer) => peer.id === item.id) && !known.has(item.id),
      )
      .map((item) => ({ id: item.id, name: item.nickname, trusted: true }))
    return [
      ...filteredOffline.map((item) => ({ ...item, trusted: false })),
      ...trustedOffline,
    ].sort((a, b) => trustLevelOf(b.id) - trustLevelOf(a.id))
  }, [filteredOffline, filteredTrusted, onlineDevices])

  /** 置顶的分身排在最前，其余保持手动顺序 */
  const orderedShadowPeers = useMemo(
    () => [
      ...shadowPeers.filter((item) => item.pinned),
      ...shadowPeers.filter((item) => !item.pinned),
    ],
    [shadowPeers],
  )

  /** 按本机保存的顺序排序设备，未记录顺序的设备保持原有相对顺序 */
  const sortByDeviceOrder = <T extends { id: string }>(items: T[]): T[] => {
    if (deviceOrder.length === 0) return items
    const rank = new Map(deviceOrder.map((id, index) => [id, index]))
    return [...items].sort(
      (a, b) =>
        (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    )
  }

  const orderedOnlineTrusted = sortByDeviceOrder(onlineTrusted)
  const orderedOnlineDevices = sortByDeviceOrder(filteredOnlineDevices)
  const orderedOfflineDevices = sortByDeviceOrder(offlineDevices)

  /** 搜索下拉结果：覆盖影分身、信任设备、在线与离线设备 */
  const searchResults = useMemo(() => {
    const key = keyword.trim().toLowerCase()
    if (!key) return []
    const seen = new Set<string>()
    const results: SearchResult[] = []
    const add = (result: SearchResult, fields: (string | undefined)[]) => {
      if (seen.has(result.id)) return
      if (!fields.some((field) => field?.toLowerCase().includes(key))) return
      seen.add(result.id)
      results.push(result)
    }

    orderedShadowPeers.forEach((item, index) => {
      const name = aliases[item.id] || item.name || t('sidebar.shadowName', { n: index + 1 })
      add({ id: item.id, name, detail: t('sidebar.shadowDevices'), section: 'shadow' }, [
        name,
        item.id,
        deviceCode(item.id),
      ])
    })

    trustedPeers.forEach((item) => {
      const online = onlineDevices.find((peer) => peer.id === item.id)
      const name = aliases[item.id] || online?.nickname || item.nickname
      add(
        {
          id: item.id,
          name,
          detail: online ? `${online.ip}:${online.port}` : t('sidebar.offline'),
          section: online ? 'trusted' : 'offline',
        },
        [name, item.nickname, online?.ip, item.id, deviceCode(item.id)],
      )
    })

    onlineDevices.forEach((peer) => {
      if (trustedIds.has(peer.id)) return
      const name = aliases[peer.id] || peer.nickname
      add({ id: peer.id, name, detail: `${peer.ip}:${peer.port}`, section: 'online' }, [
        name,
        peer.nickname,
        peer.ip,
        peer.id,
        deviceCode(peer.id),
      ])
    })

    offline.forEach((item) => {
      const name = aliases[item.id] || item.name
      add({ id: item.id, name, detail: t('sidebar.offline'), section: 'offline' }, [
        name,
        item.name,
        item.id,
        deviceCode(item.id),
      ])
    })

    return results
  }, [keyword, orderedShadowPeers, aliases, trustedPeers, onlineDevices, trustedIds, offline, t])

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

  /** 点击搜索结果：展开对应分区并进入会话 */
  const selectSearchResult = (result: SearchResult) => {
    setKeyword('')
    setOpenSection(result.section)
    onOpen(result.id)
  }

  const renderTrustMenu = (
    peerId: string,
    nickname: string,
    level: number,
    online: boolean,
  ) => (
    <ContextMenuContent>
      <ContextMenuItem
        startContent={<PencilLine size={14} />}
        onSelect={() => openAliasEditor(peerId, nickname)}
      >
        {t('sidebar.setAlias')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        disabled={level === 1}
        startContent={<ShieldCheck size={14} />}
        onSelect={() => onSetTrust(peerId, nickname, 1)}
      >
        {t('sidebar.trustNormal')}
      </ContextMenuItem>
      {online && level < 2 && (
        <ContextMenuItem
          startContent={<ShieldCheck size={14} />}
          onSelect={() => onStartAbsoluteTrust(peerId, nickname)}
        >
          {t('sidebar.trustAbsolute')}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        disabled={level === 0}
        destructive
        startContent={<ShieldOff size={14} />}
        onSelect={() => onSetTrust(peerId, nickname, 0)}
      >
        {t('sidebar.trustCancel')}
      </ContextMenuItem>
    </ContextMenuContent>
  )

  return (
    <aside className="sidebar" style={{ width }}>
      <div
        className="sidebar-resizer"
        title={t('sidebar.resizeHint')}
        onPointerDown={beginResize}
      />
      <div className="profile">
        <Avatar name={self.nickname} size={48} status="online" platform="windows" />
        <div className="profile-main">
          <div className="profile-name" title={self.nickname}>{self.nickname}</div>
          <div className="profile-sub" title={`${self.ip}:${self.httpPort}`}>
            <span className="profile-sub-text">
              {t('sidebar.onlineStatus', { address: `${self.ip}:${self.httpPort}` })}
            </span>
          </div>
          <div className="profile-code">
            <span className="profile-code-label">{t('sidebar.deviceCode')}</span>
            <code className="device-chip" title={self.id}>{myCode}</code>
          </div>
        </div>
      </div>

      <div className="search-box">
        <IconSearch size={15} />
        <input
          value={keyword}
          placeholder={t('sidebar.searchPlaceholder')}
          onChange={(event) => setKeyword(event.target.value)}
        />
        {keyword.trim() && (
          <div className="search-results" role="listbox">
            {searchResults.length === 0 ? (
              <div className="search-results-empty">{t('devicePicker.empty')}</div>
            ) : (
              searchResults.map((result) => (
                <button
                  key={result.id}
                  type="button"
                  role="option"
                  aria-selected={activePeerId === result.id}
                  className="search-result"
                  onClick={() => selectSearchResult(result)}
                >
                  <span className="search-result-name">{result.name}</span>
                  <span className="search-result-detail">{result.detail}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div className="section-head">
        <span>{t('sidebar.favorites')}</span>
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
      </div>

      <div className="sidebar-mid">
        {/* 侧边栏列表不做任何动效 */}
        <MotionConfig reducedMotion="always">
        <section className={`device-section ${openSection === 'shadow' ? 'open' : ''}`} data-drag-section="shadow">
          <div
            className="section-head section-head-toggle"
            role="button"
            tabIndex={0}
            aria-expanded={openSection === 'shadow'}
            onClick={() => setOpenSection((current) => (current === 'shadow' ? null : 'shadow'))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              setOpenSection((current) => (current === 'shadow' ? null : 'shadow'))
            }}
          >
            <span className="section-head-button">
              <ChevronDown size={14} className={openSection === 'shadow' ? 'open' : ''} />
              <span>{t('sidebar.shadowDevices')}</span>
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="section-head-action"
                  aria-label={t('sidebar.shadowCreate')}
                  onClick={(event) => {
                    event.stopPropagation()
                    onCreateShadow()
                  }}
                  onKeyDown={(event) => event.stopPropagation()}
                >
                  <Plus size={15} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('sidebar.shadowCreate')}</TooltipContent>
            </Tooltip>
          </div>
          {openSection === 'shadow' && (
            <Reorder.Group
              as="div"
              axis="y"
              layoutScroll
              className="peer-list device-list shadow-list"
              values={orderedShadowPeers.map((item) => item.id)}
              onReorder={handleShadowReorder}
            >
            {orderedShadowPeers.map((item, index) => {
              const name =
                aliases[item.id] || item.name || t('sidebar.shadowName', { n: index + 1 })
              const count = unread[item.id] ?? 0
              return (
                <ContextMenu key={item.id}>
                  <ContextMenuTrigger asChild>
                    <Reorder.Item
                      value={item.id}
                      as="div"
                      whileDrag={{ opacity: 0.45 }}
                      className={`peer-item shadow-item ${activePeerId === item.id ? 'active' : ''} ${dropTargetId === item.id || externalDragPeerId === item.id ? 'drop-target' : ''}`}
                      data-drop-peer-id={item.id}
                      role="button"
                      tabIndex={0}
                      aria-current={activePeerId === item.id}
                      onClick={() => openPeer(item.id)}
                      onDoubleClick={() => openPeer(item.id)}
                      onKeyDown={(event) => openPeerOnKeyDown(event, item.id)}
                      onDragStart={beginReorder}
                      onDragEnd={endReorder}
                      onDragOver={(event) => handleDragOver(event, item.id)}
                      onDragLeave={(event) => handleDragLeave(event, item.id)}
                      onDrop={(event) => handleDrop(event, item.id)}
                    >
                      <EntryIcon tone="shadow">
                        <Monitor size={18} />
                      </EntryIcon>
                      <div className="peer-info">
                        <div className="peer-name-row">
                          <span className="peer-name">{name}</span>
                          {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                        </div>
                      </div>
                      {shadowPeers.length > 1 && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="offline-delete-btn"
                              aria-label={t('sidebar.shadowDelete')}
                              onClick={(event) => {
                                event.stopPropagation()
                                onDeleteShadow(item.id)
                              }}
                              onDoubleClick={(event) => event.stopPropagation()}
                              onKeyDown={(event) => event.stopPropagation()}
                            >
                              <Trash2 size={15} />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{t('sidebar.shadowDelete')}</TooltipContent>
                        </Tooltip>
                      )}
                    </Reorder.Item>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <ContextMenuItem
                      startContent={item.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                      onSelect={() => onToggleShadowPin(item.id)}
                    >
                      {item.pinned ? t('sidebar.shadowUnpin') : t('sidebar.shadowPin')}
                    </ContextMenuItem>
                    <ContextMenuItem
                      startContent={<PencilLine size={14} />}
                      onSelect={() => openAliasEditor(item.id, name)}
                    >
                      {t('sidebar.setAlias')}
                    </ContextMenuItem>
                    {shadowPeers.length > 1 && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem
                          destructive
                          startContent={<Trash2 size={14} />}
                          onSelect={() => onDeleteShadow(item.id)}
                        >
                          {t('sidebar.shadowDelete')}
                        </ContextMenuItem>
                      </>
                    )}
                  </ContextMenuContent>
                </ContextMenu>
              )
            })}
            </Reorder.Group>
          )}
        </section>

        <section className={`device-section ${openSection === 'trusted' ? 'open' : ''}`} data-drag-section="trusted">
          <div
            className="section-head section-head-toggle"
            role="button"
            tabIndex={0}
            aria-expanded={openSection === 'trusted'}
            onClick={() => setOpenSection((current) => (current === 'trusted' ? null : 'trusted'))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              setOpenSection((current) => (current === 'trusted' ? null : 'trusted'))
            }}
          >
            <span className="section-head-button">
              <ChevronDown size={14} className={openSection === 'trusted' ? 'open' : ''} />
              <span>{t('sidebar.trustedDevices', { count: onlineTrusted.length })}</span>
            </span>
          </div>
          {openSection === 'trusted' && (
            <Reorder.Group
              as="div"
              axis="y"
              layoutScroll
              className="peer-list device-list trusted-list"
              values={orderedOnlineTrusted.map((item) => item.id)}
              onReorder={handleDeviceReorder}
            >
              {orderedOnlineTrusted.map((item) => {
                const online = onlineDevices.find((peer) => peer.id === item.id)
                const count = unread[item.id] ?? 0
                return (
                  <ContextMenu key={item.id}>
                    <ContextMenuTrigger asChild>
                      <Reorder.Item
                        value={item.id}
                        as="div"
                        whileDrag={{ opacity: 0.45 }}
                        className={`peer-item ${online ? '' : 'offline'} ${activePeerId === item.id ? 'active' : ''} ${online && (dropTargetId === item.id || externalDragPeerId === item.id) ? 'drop-target' : ''}`}
                        data-drop-peer-id={online ? item.id : undefined}
                        role="button"
                        tabIndex={0}
                        aria-current={activePeerId === item.id}
                        onClick={() => openPeer(item.id)}
                        onDoubleClick={() => openPeer(item.id)}
                        onKeyDown={(event) => openPeerOnKeyDown(event, item.id)}
                        onDragStart={beginReorder}
                        onDragEnd={endReorder}
                        onDragOver={
                          online ? (event) => handleDragOver(event, item.id) : undefined
                        }
                        onDragLeave={
                          online ? (event) => handleDragLeave(event, item.id) : undefined
                        }
                        onDrop={online ? (event) => handleDrop(event, item.id) : undefined}
                      >
                        {transferringIds.has(item.id) ? (
                          <span className="peer-transfer-avatar">
                            <PeerTransferAnimation
                              peerPlatform={online?.platform ?? inferPlatform(item.id)}
                            />
                          </span>
                        ) : (
                          <Avatar
                            name={online?.nickname ?? item.nickname}
                            size={42}
                            status={online ? 'online' : 'offline'}
                            platform={online?.platform ?? inferPlatform(item.id)}
                          />
                        )}
                        <div className="peer-info">
                          <div className="peer-name-row">
                            <span className="peer-name">{online?.nickname ?? item.nickname}</span>
                            <TrustBadge level={item.level} />
                            {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                          </div>
                          <div className="peer-sub">
                            <span className="peer-sub-text">
                              {online
                                ? `${online.ip}:${online.port}`
                                : t('sidebar.offline')}
                            </span>
                          </div>
                          <div className="peer-code">
                            {t('sidebar.deviceCode')}{' '}
                            <code className="device-chip" title={item.id}>{deviceCode(item.id)}</code>
                          </div>
                        </div>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="offline-delete-btn"
                              aria-label={t('sidebar.trustCancel')}
                              onClick={(event) => {
                                event.stopPropagation()
                                onSetTrust(item.id, item.nickname, 0)
                              }}
                              onDoubleClick={(event) => event.stopPropagation()}
                              onKeyDown={(event) => event.stopPropagation()}
                            >
                              <ShieldOff size={15} />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{t('sidebar.trustCancel')}</TooltipContent>
                        </Tooltip>
                      </Reorder.Item>
                    </ContextMenuTrigger>
                    {renderTrustMenu(item.id, item.nickname, item.level, Boolean(online))}
                  </ContextMenu>
                )
              })}
              {onlineTrusted.length === 0 && (
                <div className="list-hint">{t('devicePicker.empty')}</div>
              )}
            </Reorder.Group>
          )}
        </section>

        <section className={`device-section ${openSection === 'online' ? 'open' : ''}`} data-drag-section="online">
          <div
            className="section-head section-head-toggle"
            role="button"
            tabIndex={0}
            aria-expanded={openSection === 'online'}
            onClick={() => setOpenSection((current) => (current === 'online' ? null : 'online'))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              setOpenSection((current) => (current === 'online' ? null : 'online'))
            }}
          >
            <span className="section-head-button">
              <ChevronDown size={14} className={openSection === 'online' ? 'open' : ''} />
              <span>{t('sidebar.onlineDevices', { count: filteredOnlineDevices.length })}</span>
            </span>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="mini-btn"
                  aria-label={t('sidebar.rescan')}
                  onClick={(event) => {
                    event.stopPropagation()
                    onRefresh()
                  }}
                  onKeyDown={(event) => event.stopPropagation()}
                >
                  <IconRefresh size={14} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('sidebar.rescan')}</TooltipContent>
            </Tooltip>
          </div>
          {openSection === 'online' && (
            <Reorder.Group
              as="div"
              axis="y"
              layoutScroll
              className="peer-list device-list online-list"
              values={orderedOnlineDevices.map((peer) => peer.id)}
              onReorder={handleDeviceReorder}
            >
              {orderedOnlineDevices.map((peer) => {
                const count = unread[peer.id] ?? 0
                const level = trustLevelOf(peer.id)
                return (
                  <ContextMenu key={peer.id}>
                    <ContextMenuTrigger asChild>
                      <Reorder.Item
                        value={peer.id}
                        as="div"
                        whileDrag={{ opacity: 0.45 }}
                        className={`peer-item ${activePeerId === peer.id ? 'active' : ''} ${dropTargetId === peer.id || externalDragPeerId === peer.id ? 'drop-target' : ''}`}
                        data-drop-peer-id={peer.id}
                        role="button"
                        tabIndex={0}
                        aria-current={activePeerId === peer.id}
                        onClick={() => openPeer(peer.id)}
                        onDoubleClick={() => openPeer(peer.id)}
                        onKeyDown={(event) => openPeerOnKeyDown(event, peer.id)}
                        onDragStart={beginReorder}
                        onDragEnd={endReorder}
                        onDragOver={(event) => handleDragOver(event, peer.id)}
                        onDragLeave={(event) => handleDragLeave(event, peer.id)}
                        onDrop={(event) => handleDrop(event, peer.id)}
                      >
                        {transferringIds.has(peer.id) ? (
                          <span className="peer-transfer-avatar">
                            <PeerTransferAnimation peerPlatform={peer.platform} />
                          </span>
                        ) : (
                          <Avatar
                            name={peer.nickname}
                            size={42}
                            status="online"
                            platform={peer.platform}
                          />
                        )}
                        <div className="peer-info">
                          <div className="peer-name-row">
                            <span className="peer-name">{peer.nickname}</span>
                            {level > 0 && <TrustBadge level={level} />}
                            {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                          </div>
                          <div className="peer-sub">
                            <span className="peer-sub-text">{peer.ip}:{peer.port}</span>
                          </div>
                          <div className="peer-code">
                            {t('sidebar.deviceCode')}{' '}
                            <code className="device-chip" title={peer.id}>{deviceCode(peer.id)}</code>
                          </div>
                        </div>
                      </Reorder.Item>
                    </ContextMenuTrigger>
                    {renderTrustMenu(peer.id, peer.nickname, level, true)}
                  </ContextMenu>
                )
              })}

              {filteredOnlineDevices.length === 0 && onlineDevices.length === 0 && (
                <div className="list-hint">{t('devicePicker.empty')}</div>
              )}
              {filteredOnlineDevices.length === 0 &&
                onlineDevices.length > 0 &&
                allOnlineTrusted && (
                  <div className="list-hint">{t('devicePicker.empty')}</div>
                )}
              {filteredOnlineDevices.length === 0 &&
                onlineDevices.length > 0 &&
                !allOnlineTrusted && (
                  <div className="list-hint">{t('devicePicker.empty')}</div>
                )}
            </Reorder.Group>
          )}
        </section>

        <section className={`device-section ${openSection === 'offline' ? 'open' : ''}`} data-drag-section="offline">
            <div
              className="section-head section-head-toggle"
              role="button"
              tabIndex={0}
              aria-expanded={openSection === 'offline'}
              onClick={() => setOpenSection((current) => (current === 'offline' ? null : 'offline'))}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                setOpenSection((current) => (current === 'offline' ? null : 'offline'))
              }}
            >
              <span className="section-head-button">
                <ChevronDown size={14} className={openSection === 'offline' ? 'open' : ''} />
                <span>{t('sidebar.offlineDevices', { count: offlineDevices.length })}</span>
              </span>
            </div>
            {openSection === 'offline' && (
              <Reorder.Group
                as="div"
                axis="y"
                layoutScroll
                className="peer-list device-list offline-list"
                values={orderedOfflineDevices.map((item) => item.id)}
                onReorder={handleDeviceReorder}
              >
                {orderedOfflineDevices.map((item) => {
                  const count = unread[item.id] ?? 0
                  const level = trustLevelOf(item.id)
                  return (
                    <ContextMenu key={item.id}>
                      <ContextMenuTrigger asChild>
                        <Reorder.Item
                          value={item.id}
                          as="div"
                          whileDrag={{ opacity: 0.45 }}
                          className={`peer-item offline ${activePeerId === item.id ? 'active' : ''}`}
                          role="button"
                          tabIndex={0}
                          aria-current={activePeerId === item.id}
                          onClick={() => openPeer(item.id)}
                          onDoubleClick={() => openPeer(item.id)}
                          onKeyDown={(event) => openPeerOnKeyDown(event, item.id)}
                          onDragStart={beginReorder}
                          onDragEnd={endReorder}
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
                              {level > 0 && <TrustBadge level={level} />}
                              {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                            </div>
                            <div className="peer-sub">
                              <span className="peer-sub-text">{item.trusted ? t('sidebar.trustedOfflineItem') : null}</span>
                            </div>
                            <div className="peer-code">
                              {t('sidebar.deviceCode')}{' '}
                              <code className="device-chip" title={item.id}>{deviceCode(item.id)}</code>
                            </div>
                          </div>
                          {!item.trusted && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="offline-delete-btn"
                                  aria-label={t('sidebar.deleteOfflineChat', { name: item.name })}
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
                              <TooltipContent>{t('sidebar.deleteChat')}</TooltipContent>
                            </Tooltip>
                          )}
                        </Reorder.Item>
                      </ContextMenuTrigger>
                      {renderTrustMenu(item.id, item.name, level, false)}
                    </ContextMenu>
                  )
                })}
                {offlineDevices.length === 0 && (
                  <div className="list-hint">{t('devicePicker.empty')}</div>
                )}
              </Reorder.Group>
            )}
          </section>
        </MotionConfig>
      </div>

      <div className="sidebar-footer">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              className="sidebar-settings"
              aria-label={t('sidebar.openSettings')}
              onClick={onOpenSettings}
            >
              <span className="sidebar-settings-icon">
                <IconSettings size={18} />
              </span>
              <span className="sidebar-settings-text">
                <span className="sidebar-settings-title">{t('sidebar.settings')}</span>
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('sidebar.settings')}</TooltipContent>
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
              <AlertDialogTitle>{t('sidebar.deleteTitle')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t('sidebar.deleteDesc', { name: deleteTarget.name })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction onClick={() => onDeleteOffline(deleteTarget.id)}>
                {t('common.delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {aliasTarget && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setAliasTarget(null)
          }}
        >
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>{t('sidebar.aliasTitle')}</DialogTitle>
            </DialogHeader>
            <Input
              autoFocus
              value={aliasValue}
              placeholder={aliasTarget.name}
              maxLength={32}
              onChange={(event) => setAliasValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submitAlias()
                }
              }}
            />
            <DialogFooter>
              <Button variant="ghost" onClick={() => setAliasTarget(null)}>
                {t('common.cancel')}
              </Button>
              <Button className="alias-save-btn" onClick={submitAlias}>{t('common.save')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </aside>
  )
}
