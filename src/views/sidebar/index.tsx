import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { Check, ChevronDown, Copy, FolderOpen, MessageSquare, Monitor, MoreHorizontal, PencilLine, Pin, PinOff, Plus, Shield, ShieldCheck, ShieldOff, Star, Trash2 } from 'lucide-react'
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { deviceCode } from '../../lib/device'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import type { Peer, SelfInfo, ShadowPeer, TrustedPeer } from '../../types'

/** 侧边栏设备所属分区 */
type DeviceSection = 'shadow' | 'trusted' | 'stranger'

/** 陌生设备条目：在线设备带地址，离线设备仅保留会话信息 */
type StrangerDevice =
  | { id: string; name: string; online: true; ip: string; port: number; platform: string }
  | { id: string; name: string; online: false }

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
  onOpenSharedFiles: (peerId: string) => void
  onDeleteOffline: (peerId: string, deleteFolder: boolean) => void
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

/** 侧边栏菜单项描述：右键菜单与更多按钮共用同一份数据 */
interface MenuAction {
  key: string
  separator?: boolean
  icon?: ReactNode
  label?: string
  disabled?: boolean
  destructive?: boolean
  onSelect?: () => void
}

type MenuItemComponent = ComponentType<{
  disabled?: boolean
  destructive?: boolean
  startContent?: ReactNode
  onSelect?: (event: Event) => void
  children?: ReactNode
}>

function renderMenuActions(
  actions: MenuAction[],
  Item: MenuItemComponent,
  Separator: ComponentType,
) {
  return actions.map((action) =>
    action.separator ? (
      <Separator key={action.key} />
    ) : (
      <Item
        key={action.key}
        disabled={action.disabled}
        destructive={action.destructive}
        startContent={action.icon}
        onSelect={action.onSelect}
      >
        {action.label}
      </Item>
    ),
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
  onOpenSharedFiles,
  onDeleteOffline,
  onRefresh,
  onOpenSettings,
}: SidebarViewProps) {
  const t = useT()
  const [keyword, setKeyword] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const searchBoxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (event: PointerEvent) => {
      if (!searchBoxRef.current?.contains(event.target as Node)) setSearchOpen(false)
    }
    document.addEventListener('pointerdown', handler)
    return () => document.removeEventListener('pointerdown', handler)
  }, [])
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string
    name: string
    level: number
    /** 影分身删除走同一确认弹窗，但没有文件夹与信任关系 */
    shadow?: boolean
  } | null>(null)
  const [deleteTrustChecked, setDeleteTrustChecked] = useState(false)
  const [deleteFolderPath, setDeleteFolderPath] = useState<string | null>(null)
  const [deleteFolderChecked, setDeleteFolderChecked] = useState(false)
  const [aliasTarget, setAliasTarget] = useState<{ id: string; name: string } | null>(null)
  const [aliasValue, setAliasValue] = useState('')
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
  const myCode = deviceCode(self.id)
  const prevShadowCount = useRef(shadowPeers.length)
  const [copiedField, setCopiedField] = useState<'name' | 'addr' | 'code' | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => () => stopDragRef.current?.(), [])

  useEffect(() => () => {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
  }, [])

  const copyProfileField = async (field: 'name' | 'addr' | 'code', value: string) => {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      return
    }
    setCopiedField(field)
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => setCopiedField(null), 1500)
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
  const openDeleteTarget = (target: { id: string; name: string; level: number; shadow?: boolean }) => {
    window.setTimeout(() => setDeleteTarget(target), 0)
  }

  /** 删除设备前查询其接收文件夹，存在时才询问是否一并删除 */
  useEffect(() => {
    setDeleteTrustChecked(false)
    if (!deleteTarget) {
      setDeleteFolderPath(null)
      setDeleteFolderChecked(false)
      return
    }
    let alive = true
    setDeleteFolderPath(null)
    setDeleteFolderChecked(false)
    void api
      .peerFolderInfo(deleteTarget.id)
      .then((path) => {
        if (alive) setDeleteFolderPath(path)
      })
      .catch(() => {
        if (alive) setDeleteFolderPath(null)
      })
    return () => {
      alive = false
    }
  }, [deleteTarget])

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
          section: 'trusted',
        },
        [name, item.nickname, online?.ip, item.id, deviceCode(item.id)],
      )
    })

    onlineDevices.forEach((peer) => {
      if (trustedIds.has(peer.id)) return
      const name = aliases[peer.id] || peer.nickname
      add({ id: peer.id, name, detail: `${peer.ip}:${peer.port}`, section: 'stranger' }, [
        name,
        peer.nickname,
        peer.ip,
        peer.id,
        deviceCode(peer.id),
      ])
    })

    offline.forEach((item) => {
      const name = aliases[item.id] || item.name
      add({ id: item.id, name, detail: t('sidebar.offline'), section: 'stranger' }, [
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
    setSearchOpen(false)
    setOpenSection(result.section)
    onOpen(result.id)
  }

  const trustMenuActions = (
    peerId: string,
    nickname: string,
    level: number,
    online: boolean,
    allowDelete = false,
  ): MenuAction[] => [
    {
      key: 'alias',
      icon: <PencilLine size={14} />,
      label: t('sidebar.setAlias'),
      onSelect: () => openAliasEditor(peerId, nickname),
    },
    { key: 'sep-trust', separator: true },
    {
      key: 'absolute',
      icon: <ShieldCheck size={14} />,
      label: t('sidebar.trustAbsolute'),
      disabled: level >= 2 || !online,
      onSelect: () => onStartAbsoluteTrust(peerId, nickname),
    },
    {
      key: 'normal',
      icon: <Shield size={14} />,
      label: t('sidebar.trustNormal'),
      disabled: level === 1,
      onSelect: () => onSetTrust(peerId, nickname, 1),
    },
    {
      key: 'stranger',
      icon: <ShieldOff size={14} />,
      label: t('sidebar.trustStranger'),
      disabled: level === 0,
      onSelect: () => onSetTrust(peerId, nickname, 0),
    },
    { key: 'sep-share', separator: true },
    {
      key: 'share-files',
      icon: <FolderOpen size={14} />,
      label: t('sidebar.shareFiles'),
      disabled: level < 2 || !online,
      onSelect: () => onOpenSharedFiles(peerId),
    },
    ...(allowDelete
      ? [
          { key: 'sep-delete', separator: true },
          {
            key: 'delete-device',
            icon: <Trash2 size={14} />,
            label: t('sidebar.deleteDevice'),
            destructive: true,
            onSelect: () => openDeleteTarget({ id: peerId, name: nickname, level }),
          },
        ]
      : []),
  ]

  const shadowMenuActions = (item: ShadowPeer, name: string): MenuAction[] => [
    {
      key: 'pin',
      icon: item.pinned ? <PinOff size={14} /> : <Pin size={14} />,
      label: item.pinned ? t('sidebar.shadowUnpin') : t('sidebar.shadowPin'),
      onSelect: () => onToggleShadowPin(item.id),
    },
    {
      key: 'alias',
      icon: <PencilLine size={14} />,
      label: t('sidebar.setAlias'),
      onSelect: () => openAliasEditor(item.id, name),
    },
    ...(shadowPeers.length > 1
      ? [
          { key: 'sep-delete', separator: true },
          {
            key: 'delete',
            icon: <Trash2 size={14} />,
            label: t('sidebar.shadowDelete'),
            destructive: true,
            onSelect: () =>
              openDeleteTarget({ id: item.id, name, level: 0, shadow: true }),
          },
        ]
      : []),
  ]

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
          <button
            type="button"
            className="profile-name profile-copyable"
            title={copiedField === 'name' ? t('common.copied') : self.nickname}
            onClick={() => void copyProfileField('name', self.nickname)}
          >
            <span className="profile-copy-text">{self.nickname}</span>
            <span className={`profile-copy-icon${copiedField === 'name' ? ' copied' : ''}`}>
              {copiedField === 'name' ? <Check size={12} /> : <Copy size={12} />}
            </span>
          </button>
          <button
            type="button"
            className="profile-sub profile-copyable"
            title={copiedField === 'addr' ? t('common.copied') : `${self.ip}:${self.httpPort}`}
            onClick={() => void copyProfileField('addr', `${self.ip}:${self.httpPort}`)}
          >
            <span className="profile-sub-text">
              {t('sidebar.onlineStatus', { address: `${self.ip}:${self.httpPort}` })}
            </span>
            <span className={`profile-copy-icon${copiedField === 'addr' ? ' copied' : ''}`}>
              {copiedField === 'addr' ? <Check size={12} /> : <Copy size={12} />}
            </span>
          </button>
          <button
            type="button"
            className="profile-code profile-copyable"
            title={copiedField === 'code' ? t('common.copied') : myCode}
            onClick={() => void copyProfileField('code', myCode)}
          >
            <span className="profile-code-label">{t('sidebar.deviceCode')}</span>
            <code className="device-chip">{myCode}</code>
            <span className={`profile-copy-icon${copiedField === 'code' ? ' copied' : ''}`}>
              {copiedField === 'code' ? <Check size={12} /> : <Copy size={12} />}
            </span>
          </button>
        </div>
      </div>

      <div className="search-box" ref={searchBoxRef}>
        <IconSearch size={15} />
        <input
          value={keyword}
          placeholder={t('sidebar.searchPlaceholder')}
          onFocus={() => setSearchOpen(true)}
          onChange={(event) => {
            setKeyword(event.target.value)
            setSearchOpen(true)
          }}
        />
        {keyword.trim() && searchOpen && (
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
                    setOpenSection('shadow')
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
              const actions = shadowMenuActions(item, name)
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
                        </div>
                      </div>
                      <div className={`peer-more-slot${count > 0 ? ' has-unread' : ''}`}>
                        {count > 0 && <span className="badge peer-unread">{count > 99 ? '99+' : count}</span>}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="peer-more-btn"
                              onClick={(event) => event.stopPropagation()}
                              onDoubleClick={(event) => event.stopPropagation()}
                              onKeyDown={(event) => event.stopPropagation()}
                            >
                              <MoreHorizontal size={16} />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {renderMenuActions(actions, DropdownMenuItem, DropdownMenuSeparator)}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </Reorder.Item>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    {renderMenuActions(actions, ContextMenuItem, ContextMenuSeparator)}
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
              <span>
                {t('sidebar.trustedDevices', {
                  count: `${trustedOnlineCount}/${orderedTrusted.length}`,
                })}
              </span>
            </span>
            {openSection !== 'trusted' && trustedUnreadCount > 0 && (
              <span className="section-head-unread">
                ({trustedUnreadCount > 99 ? '99+' : trustedUnreadCount})
              </span>
            )}
          </div>
          {openSection === 'trusted' && (
            <Reorder.Group
              as="div"
              axis="y"
              layoutScroll
              className="peer-list device-list trusted-list"
              values={orderedTrusted.map((item) => item.id)}
              onReorder={handleDeviceReorder}
            >
              {orderedTrusted.map((item) => {
                const online = onlineDevices.find((peer) => peer.id === item.id)
                const count = unread[item.id] ?? 0
                const actions = trustMenuActions(
                  item.id,
                  item.nickname,
                  item.level,
                  Boolean(online),
                  !online,
                )
                return (
                  <ContextMenu key={item.id}>
                    <ContextMenuTrigger asChild>
                      <Reorder.Item
                        value={item.id}
                        as="div"
                        whileDrag={{ opacity: 0.45 }}
                        className={`peer-item ${online ? '' : 'offline'} ${activePeerId === item.id ? 'active' : ''} ${dropTargetId === item.id || externalDragPeerId === item.id ? 'drop-target' : ''}`}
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
                          </div>
                          {online && (
                            <div className="peer-sub">
                              <span className="peer-sub-text">{`${online.ip}:${online.port}`}</span>
                            </div>
                          )}
                          <div className="peer-code">
                            {t('sidebar.deviceCode')}{' '}
                            <code className="device-chip" title={item.id}>{deviceCode(item.id)}</code>
                          </div>
                        </div>
                        <div className={`peer-more-slot${count > 0 ? ' has-unread' : ''}`}>
                          {count > 0 && <span className="badge peer-unread">{count > 99 ? '99+' : count}</span>}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="peer-more-btn"
                                onClick={(event) => event.stopPropagation()}
                                onDoubleClick={(event) => event.stopPropagation()}
                                onKeyDown={(event) => event.stopPropagation()}
                              >
                                <MoreHorizontal size={16} />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {renderMenuActions(actions, DropdownMenuItem, DropdownMenuSeparator)}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </Reorder.Item>
                    </ContextMenuTrigger>
                    <ContextMenuContent>
                      {renderMenuActions(actions, ContextMenuItem, ContextMenuSeparator)}
                    </ContextMenuContent>
                  </ContextMenu>
                )
              })}
              {orderedTrusted.length === 0 && (
                <div className="list-hint">{t('devicePicker.empty')}</div>
              )}
            </Reorder.Group>
          )}
        </section>

        <section className={`device-section ${openSection === 'stranger' ? 'open' : ''}`} data-drag-section="stranger">
            <div
              className="section-head section-head-toggle"
              role="button"
              tabIndex={0}
              aria-expanded={openSection === 'stranger'}
              onClick={() => setOpenSection((current) => (current === 'stranger' ? null : 'stranger'))}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                setOpenSection((current) => (current === 'stranger' ? null : 'stranger'))
              }}
            >
              <span className="section-head-button">
                <ChevronDown size={14} className={openSection === 'stranger' ? 'open' : ''} />
                <span>{t('sidebar.strangerDevices', { count: orderedStrangerDevices.length })}</span>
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
            {openSection === 'stranger' && (
              <Reorder.Group
                as="div"
                axis="y"
                layoutScroll
                className="peer-list device-list offline-list"
                values={orderedStrangerDevices.map((item) => item.id)}
                onReorder={handleDeviceReorder}
              >
                {orderedStrangerDevices.map((item) => {
                  const count = unread[item.id] ?? 0
                  const level = trustLevelOf(item.id)
                  const actions = trustMenuActions(
                    item.id,
                    item.name,
                    level,
                    item.online,
                    !item.online,
                  )
                  return (
                    <ContextMenu key={item.id}>
                      <ContextMenuTrigger asChild>
                        <Reorder.Item
                          value={item.id}
                          as="div"
                          whileDrag={{ opacity: 0.45 }}
                          className={`peer-item ${item.online ? '' : 'offline'} ${activePeerId === item.id ? 'active' : ''} ${dropTargetId === item.id || externalDragPeerId === item.id ? 'drop-target' : ''}`}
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
                          {item.online && transferringIds.has(item.id) ? (
                            <span className="peer-transfer-avatar">
                              <PeerTransferAnimation peerPlatform={item.platform} />
                            </span>
                          ) : (
                            <Avatar
                              name={item.name}
                              size={42}
                              status={item.online ? 'online' : 'offline'}
                              platform={item.online ? item.platform : inferPlatform(item.id)}
                            />
                          )}
                          <div className="peer-info">
                            <div className="peer-name-row">
                              <span className="peer-name">{item.name}</span>
                              {level > 0 && <TrustBadge level={level} />}
                            </div>
                            {item.online && (
                              <div className="peer-sub">
                                <span className="peer-sub-text">{`${item.ip}:${item.port}`}</span>
                              </div>
                            )}
                            <div className="peer-code">
                              {t('sidebar.deviceCode')}{' '}
                              <code className="device-chip" title={item.id}>{deviceCode(item.id)}</code>
                            </div>
                          </div>
                          <div className={`peer-more-slot${count > 0 ? ' has-unread' : ''}`}>
                            {count > 0 && <span className="badge peer-unread">{count > 99 ? '99+' : count}</span>}
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="peer-more-btn"
                                  onClick={(event) => event.stopPropagation()}
                                  onDoubleClick={(event) => event.stopPropagation()}
                                  onKeyDown={(event) => event.stopPropagation()}
                                >
                                  <MoreHorizontal size={16} />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                {renderMenuActions(actions, DropdownMenuItem, DropdownMenuSeparator)}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </Reorder.Item>
                      </ContextMenuTrigger>
                      <ContextMenuContent>
                        {renderMenuActions(actions, ContextMenuItem, ContextMenuSeparator)}
                      </ContextMenuContent>
                    </ContextMenu>
                  )
                })}
                {orderedStrangerDevices.length === 0 && (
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
              <AlertDialogTitle>
                {deleteTarget.shadow
                  ? t('sidebar.deleteShadowTitle')
                  : t('sidebar.deleteDeviceTitle')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {deleteTarget.shadow
                  ? t('sidebar.deleteShadowDesc', { name: deleteTarget.name })
                  : t('sidebar.deleteDeviceDesc', { name: deleteTarget.name })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteTarget.level === 2 && (
              <label className="delete-folder-option">
                <input
                  type="checkbox"
                  checked={deleteTrustChecked}
                  onChange={(event) => setDeleteTrustChecked(event.target.checked)}
                />
                <span>{t('sidebar.deleteTrustOption', { name: deleteTarget.name })}</span>
              </label>
            )}
            {deleteFolderPath && (
              <label className="delete-folder-option">
                <input
                  type="checkbox"
                  checked={deleteFolderChecked}
                  onChange={(event) => setDeleteFolderChecked(event.target.checked)}
                />
                <span>
                  {t('sidebar.deleteFolderOption')}
                  <code className="device-chip" title={deleteFolderPath}>
                    {deleteFolderPath}
                  </code>
                </span>
              </label>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className="modal-danger-btn"
                disabled={deleteTarget.level === 2 && !deleteTrustChecked}
                onClick={() => {
                  if (deleteTarget.shadow) {
                    onDeleteShadow(deleteTarget.id, Boolean(deleteFolderPath && deleteFolderChecked))
                    return
                  }
                  if (deleteTarget.level > 0) {
                    onSetTrust(deleteTarget.id, deleteTarget.name, 0)
                  }
                  onDeleteOffline(
                    deleteTarget.id,
                    Boolean(deleteFolderPath && deleteFolderChecked),
                  )
                }}
              >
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
              <Button className="alias-save-btn modal-primary-btn" onClick={submitAlias}>{t('common.save')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </aside>
  )
}
