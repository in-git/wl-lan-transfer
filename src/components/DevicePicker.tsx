import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Check, Search, ShieldCheck, Trash2, X } from 'lucide-react'
import Avatar from './Avatar'
import { Button } from './ui/button'
import { Input } from './ui/input'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { deviceCode } from '../lib/device'
import { useT } from '../i18n'
import type { Peer, ShadowPeer, TrustedPeer } from '../types'

export interface DevicePickerOptions {
  title?: string
  description?: string
  /** 当前所在会话的设备 id，仅用于列表中标记「当前」，不会被过滤 */
  currentPeerId?: string
}

interface DevicePickerRequest {
  options: DevicePickerOptions
  resolve: (peerIds: string[] | null) => void
}

interface DevicePickerContextValue {
  pickDevice: (options?: DevicePickerOptions) => Promise<string[] | null>
}

const DevicePickerContext = createContext<DevicePickerContextValue | null>(null)

export function useDevicePicker(): DevicePickerContextValue {
  const context = useContext(DevicePickerContext)
  if (!context) throw new Error('useDevicePicker must be used within DevicePickerProvider')
  return context
}

interface DevicePickerProviderProps {
  peers: Peer[]
  trustedPeers: TrustedPeer[]
  offline: { id: string; name: string }[]
  shadowPeers: ShadowPeer[]
  aliases: Record<string, string>
  children: ReactNode
}

type SectionKey = 'shadow' | 'trusted' | 'stranger'
type TabKey = 'all' | SectionKey

/**
 * 信任徽标分三个层级：
 * - 绝对信任（level 2）：双盾
 * - 普通信任（level 1）：单盾
 * - 陌生设备（level 0）：无盾
 */
function TrustShield({ level }: { level: number }) {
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

interface PickerItem {
  id: string
  name: string
  online: boolean
  platform?: string
  address?: string
  level: number
  group: SectionKey
  /** 信任但已离线 */
  trustedOffline?: boolean
  /** 本机影分身 */
  shadow?: boolean
}

/** 全局设备选择器：任意位置通过 useDevicePicker 唤起，返回所选设备 id 列表 */
export function DevicePickerProvider({
  peers,
  trustedPeers,
  offline,
  shadowPeers,
  aliases,
  children,
}: DevicePickerProviderProps) {
  const t = useT()
  const [request, setRequest] = useState<DevicePickerRequest | null>(null)
  const requestRef = useRef<DevicePickerRequest | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [search, setSearch] = useState('')
  const [activeTab, setActiveTab] = useState<TabKey>('all')

  const pickDevice = useCallback((options: DevicePickerOptions = {}) => {
    return new Promise<string[] | null>((resolve) => {
      // 同一时间只保留一个选择请求，旧请求直接取消
      requestRef.current?.resolve(null)
      const next = { options, resolve }
      requestRef.current = next
      setSelectedIds(new Set())
      setSearch('')
      setActiveTab('all')
      setRequest(next)
    })
  }, [])

  const settle = useCallback((peerIds: string[] | null) => {
    const current = requestRef.current
    requestRef.current = null
    setRequest(null)
    setSelectedIds(new Set())
    setSearch('')
    setActiveTab('all')
    current?.resolve(peerIds)
  }, [])

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const value = useMemo(() => ({ pickDevice }), [pickDevice])

  const onlineById = useMemo(() => new Map(peers.map((peer) => [peer.id, peer])), [peers])
  const trustedIds = useMemo(() => new Set(trustedPeers.map((peer) => peer.id)), [trustedPeers])
  const shadowIds = useMemo(() => new Set(shadowPeers.map((peer) => peer.id)), [shadowPeers])

  const shadowItems = useMemo<PickerItem[]>(() => {
    const ordered = [
      ...shadowPeers.filter((peer) => peer.pinned),
      ...shadowPeers.filter((peer) => !peer.pinned),
    ]
    return ordered.map((peer, index) => ({
      id: peer.id,
      name: aliases[peer.id] || peer.name || t('sidebar.shadowName', { n: index + 1 }),
      // 影分身即本机，不存在离线状态
      online: true,
      level: 0,
      group: 'shadow',
      shadow: true,
    }))
  }, [shadowPeers, aliases, t])

  const trustedItems = useMemo<PickerItem[]>(
    () =>
      [...trustedPeers]
        .sort(
          (a, b) =>
            Number(onlineById.has(b.id)) - Number(onlineById.has(a.id)) || b.level - a.level,
        )
        .map<PickerItem>((peer) => {
          const online = onlineById.get(peer.id)
          return {
            id: peer.id,
            name: online?.nickname ?? peer.nickname,
            online: Boolean(online),
            platform: online?.platform,
            address: online ? `${online.ip}:${online.port}` : undefined,
            level: peer.level,
            group: 'trusted',
            trustedOffline: !online,
          }
        }),
    [trustedPeers, onlineById],
  )

  const strangerItems = useMemo<PickerItem[]>(() => {
    const online = peers
      .filter((peer) => !trustedIds.has(peer.id) && !shadowIds.has(peer.id))
      .map<PickerItem>((peer) => ({
        id: peer.id,
        name: peer.nickname,
        online: true,
        platform: peer.platform,
        address: `${peer.ip}:${peer.port}`,
        level: 0,
        group: 'stranger',
      }))
    const offlineItems = offline
      .filter((item) => !trustedIds.has(item.id) && !shadowIds.has(item.id))
      .map<PickerItem>((item) => ({
        id: item.id,
        name: item.name,
        online: false,
        level: 0,
        group: 'stranger',
      }))
    return [...online, ...offlineItems]
  }, [peers, offline, trustedIds, shadowIds])

  const renderItem = (item: PickerItem) => {
    const isCurrent = request?.options.currentPeerId === item.id
    const selected = selectedIds.has(item.id)
    return (
      <div
        key={item.id}
        className={`peer-item device-picker-item${item.online ? '' : ' offline'}${selected ? ' is-selected' : ''}`}
        role="button"
        aria-pressed={selected}
        tabIndex={0}
        onClick={() => toggleSelect(item.id)}
        onDoubleClick={() => settle([item.id])}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          toggleSelect(item.id)
        }}
      >
        <Avatar
          name={item.name}
          size={40}
          status={item.online ? 'online' : 'offline'}
          platform={item.platform ?? (/^\d{6,12}$/.test(item.id) ? 'android' : 'windows')}
        />
        <div className="peer-info">
          <div className="peer-name-row">
            <span className="peer-name">{item.name}</span>
            {item.level > 0 && <TrustShield level={item.level} />}
            {isCurrent && <span className="device-picker-tag">{t('devicePicker.current')}</span>}
          </div>
          <div className="peer-sub">
            <span className="peer-sub-text">
              {item.address ??
                (item.shadow
                  ? t('sidebar.shadowDevices')
                  : item.trustedOffline
                    ? t('sidebar.trustedOfflineItem')
                    : t('sidebar.offline'))}
            </span>
          </div>
          <div className="peer-code">
            {t('sidebar.deviceCode')}{' '}
            <code className="device-chip" title={item.id}>{deviceCode(item.id)}</code>
          </div>
        </div>
        <span className={`device-picker-check${selected ? ' checked' : ''}`} aria-hidden="true">
          {selected && <Check size={12} strokeWidth={3} />}
        </span>
      </div>
    )
  }

  const allItems = useMemo(
    () => [...shadowItems, ...trustedItems, ...strangerItems],
    [shadowItems, trustedItems, strangerItems],
  )

  const visibleItems = useMemo(() => {
    const key = search.trim().toLowerCase()
    return allItems.filter((item) => {
      if (activeTab !== 'all' && item.group !== activeTab) return false
      if (!key) return true
      return [item.name, item.address, item.id, deviceCode(item.id)]
        .some((value) => (value ?? '').toLowerCase().includes(key))
    })
  }, [allItems, activeTab, search])

  const selectedItems = useMemo(
    () => allItems.filter((item) => selectedIds.has(item.id)),
    [allItems, selectedIds],
  )

  const tabs: { key: TabKey; label: string }[] = [
    { key: 'all', label: t('devicePicker.all') },
    { key: 'shadow', label: t('sidebar.shadowDevices') },
    { key: 'trusted', label: t('sidebar.trustedDevices', { count: trustedItems.length }) },
    { key: 'stranger', label: t('sidebar.strangerDevices', { count: strangerItems.length }) },
  ]

  return (
    <DevicePickerContext.Provider value={value}>
      {children}
      <Dialog
        open={Boolean(request)}
        onOpenChange={(next) => {
          if (!next) settle(null)
        }}
      >
        <DialogContent className="device-picker-dialog" tabIndex={-1}>
          <DialogHeader className="device-picker-header">
            <DialogTitle>{request?.options.title ?? t('devicePicker.title')}</DialogTitle>
          </DialogHeader>
          <div className="device-picker-body">
            <div className="device-picker-left">
              <div className="device-picker-search">
                <Search size={15} aria-hidden="true" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('devicePicker.search')}
                  aria-label={t('devicePicker.search')}
                />
                {search && (
                  <button
                    type="button"
                    className="device-picker-search-clear"
                    aria-label={t('common.close')}
                    onClick={() => setSearch('')}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              <div className="device-picker-tabs" role="tablist" aria-label={t('devicePicker.title')}>
                {tabs.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.key}
                    className={`device-picker-tab${activeTab === tab.key ? ' active' : ''}`}
                    onClick={() => setActiveTab(tab.key)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="device-picker-list">
                {visibleItems.map(renderItem)}
                {visibleItems.length === 0 && (
                  <div className="list-hint">{t('devicePicker.empty')}</div>
                )}
              </div>
            </div>
            <aside className="device-picker-right">
              <div className="device-picker-selected-head">
                <span>
                  {t('devicePicker.selectedTitle')} <strong>{selectedItems.length}</strong>
                </span>
                <button
                  type="button"
                  className="device-picker-clear"
                  disabled={selectedItems.length === 0}
                  onClick={() => setSelectedIds(new Set())}
                >
                  {t('devicePicker.clear')}
                </button>
              </div>
              <div className="device-picker-selected-list">
                {selectedItems.length === 0 ? (
                  <div className="device-picker-selected-empty">
                    <svg viewBox="0 0 120 120" fill="none" aria-hidden="true">
                      <circle
                        cx="60"
                        cy="60"
                        r="46"
                        stroke="currentColor"
                        strokeOpacity="0.2"
                        strokeWidth="1.5"
                        strokeDasharray="4 6"
                      />
                      <rect
                        x="26"
                        y="42"
                        width="34"
                        height="24"
                        rx="4"
                        stroke="currentColor"
                        strokeOpacity="0.45"
                        strokeWidth="2"
                      />
                      <path
                        d="M22 72h42"
                        stroke="currentColor"
                        strokeOpacity="0.45"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                      <rect
                        x="72"
                        y="46"
                        width="20"
                        height="32"
                        rx="4"
                        stroke="currentColor"
                        strokeOpacity="0.45"
                        strokeWidth="2"
                      />
                      <circle cx="82" cy="70" r="1.6" fill="currentColor" fillOpacity="0.45" />
                      <path
                        d="M60 54h12"
                        stroke="currentColor"
                        strokeOpacity="0.3"
                        strokeWidth="2"
                        strokeDasharray="3 4"
                        strokeLinecap="round"
                      />
                    </svg>
                    <span>{t('devicePicker.emptySelected')}</span>
                    <span className="device-picker-empty-hint">
                      {t('devicePicker.emptySelectedHint')}
                    </span>
                  </div>
                ) : (
                  selectedItems.map((item) => (
                    <div className="device-picker-selected-card" key={item.id}>
                      <Avatar
                        name={item.name}
                        size={32}
                        status={item.online ? 'online' : 'offline'}
                        platform={item.platform ?? (/^\d{6,12}$/.test(item.id) ? 'android' : 'windows')}
                      />
                      <div className="device-picker-selected-info">
                        <div className="device-picker-selected-name">{item.name}</div>
                        <div className="device-picker-selected-sub">
                          {item.address ??
                            (item.shadow
                              ? t('sidebar.shadowDevices')
                              : item.trustedOffline
                                ? t('sidebar.trustedOfflineItem')
                                : t('sidebar.offline'))}{' '}
                          · {deviceCode(item.id)}
                        </div>
                      </div>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            className="device-picker-remove"
                            aria-label={`${t('devicePicker.remove')} ${item.name}`}
                            onClick={() => toggleSelect(item.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>{t('devicePicker.remove')}</TooltipContent>
                      </Tooltip>
                    </div>
                  ))
                )}
              </div>
            </aside>
          </div>
          <DialogFooter className="device-picker-footer">
            <span className="device-picker-footer-count">
              {t('devicePicker.selectedCount', { count: selectedItems.length })}
            </span>
            <div className="device-picker-footer-actions">
              <Button variant="ghost" onClick={() => settle(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                className="device-picker-send-btn modal-primary-btn"
                disabled={selectedIds.size === 0}
                onClick={() => settle([...selectedIds])}
              >
                {t('devicePicker.send')}（{selectedIds.size}）
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DevicePickerContext.Provider>
  )
}
