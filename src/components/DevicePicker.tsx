import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Check, ChevronDown, ShieldCheck } from 'lucide-react'
import Avatar from './Avatar'
import { Button } from './ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
  children: ReactNode
}

type SectionKey = 'shadow' | 'trusted' | 'stranger'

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
  children,
}: DevicePickerProviderProps) {
  const t = useT()
  const [request, setRequest] = useState<DevicePickerRequest | null>(null)
  const requestRef = useRef<DevicePickerRequest | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [openSections, setOpenSections] = useState<Set<SectionKey>>(
    () => new Set<SectionKey>(['shadow', 'trusted', 'stranger']),
  )

  const pickDevice = useCallback((options: DevicePickerOptions = {}) => {
    return new Promise<string[] | null>((resolve) => {
      // 同一时间只保留一个选择请求，旧请求直接取消
      requestRef.current?.resolve(null)
      const next = { options, resolve }
      requestRef.current = next
      setSelectedIds(new Set())
      setRequest(next)
    })
  }, [])

  const settle = useCallback((peerIds: string[] | null) => {
    const current = requestRef.current
    requestRef.current = null
    setRequest(null)
    setSelectedIds(new Set())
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

  const toggleSection = (key: SectionKey) =>
    setOpenSections((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const onlineById = useMemo(() => new Map(peers.map((peer) => [peer.id, peer])), [peers])
  const trustedIds = useMemo(() => new Set(trustedPeers.map((peer) => peer.id)), [trustedPeers])
  const shadowIds = useMemo(() => new Set(shadowPeers.map((peer) => peer.id)), [shadowPeers])

  const shadowItems = useMemo<PickerItem[]>(
    () =>
      shadowPeers.map((peer) => ({
        id: peer.id,
        name: peer.name,
        // 影分身即本机，不存在离线状态
        online: true,
        level: 0,
        shadow: true,
      })),
    [shadowPeers],
  )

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
      }))
    const offlineItems = offline
      .filter((item) => !trustedIds.has(item.id) && !shadowIds.has(item.id))
      .map<PickerItem>((item) => ({
        id: item.id,
        name: item.name,
        online: false,
        level: 0,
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

  const renderSection = (key: SectionKey, label: string, items: PickerItem[]) => (
    <section className={`device-section device-picker-section${openSections.has(key) ? ' open' : ''}`}>
      <div className="section-head section-head-toggle">
        <button
          type="button"
          className="section-head-button"
          aria-expanded={openSections.has(key)}
          onClick={() => toggleSection(key)}
        >
          <ChevronDown size={14} className={openSections.has(key) ? 'open' : ''} />
          <span>{label}</span>
        </button>
      </div>
      {openSections.has(key) && (
        <div className="peer-list device-list">
          {items.map(renderItem)}
          {items.length === 0 && <div className="list-hint">{t('devicePicker.empty')}</div>}
        </div>
      )}
    </section>
  )

  const total = shadowItems.length + trustedItems.length + strangerItems.length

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
            <DialogTitle>{request?.options.title ?? t('devicePicker.title')}</DialogTitle>
            {request?.options.description && (
              <DialogDescription>{request.options.description}</DialogDescription>
            )}
          </DialogHeader>
          <div className="device-picker-list">
            {total === 0 && (
              <div className="device-picker-empty">
                <svg viewBox="0 0 120 120" fill="none" aria-hidden="true">
                  <circle
                    cx="60"
                    cy="60"
                    r="46"
                    stroke="currentColor"
                    strokeOpacity="0.18"
                    strokeWidth="1.5"
                    strokeDasharray="4 6"
                  />
                  <rect
                    x="26"
                    y="40"
                    width="36"
                    height="26"
                    rx="4"
                    stroke="currentColor"
                    strokeOpacity="0.45"
                    strokeWidth="2"
                  />
                  <path
                    d="M22 70h44"
                    stroke="currentColor"
                    strokeOpacity="0.45"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <rect
                    x="72"
                    y="44"
                    width="20"
                    height="34"
                    rx="4"
                    stroke="currentColor"
                    strokeOpacity="0.45"
                    strokeWidth="2"
                  />
                  <circle cx="82" cy="72" r="1.6" fill="currentColor" fillOpacity="0.45" />
                  <path
                    d="M62 53h10"
                    stroke="currentColor"
                    strokeOpacity="0.3"
                    strokeWidth="2"
                    strokeDasharray="3 4"
                    strokeLinecap="round"
                  />
                </svg>
                <span className="list-hint">{t('devicePicker.empty')}</span>
              </div>
            )}
            {total > 0 && (
              <>
                {renderSection('shadow', t('sidebar.shadowDevices'), shadowItems)}
                {renderSection(
                  'trusted',
                  t('sidebar.trustedDevices', { count: trustedItems.length }),
                  trustedItems,
                )}
                {renderSection(
                  'stranger',
                  t('sidebar.strangerDevices', { count: strangerItems.length }),
                  strangerItems,
                )}
              </>
            )}
          </div>
          {total > 0 && (
            <DialogFooter className="device-picker-footer">
              <Button variant="ghost" onClick={() => settle(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                className="device-picker-send-btn modal-primary-btn"
                disabled={selectedIds.size === 0}
                onClick={() => settle([...selectedIds])}
              >
                {t('devicePicker.send')}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </DevicePickerContext.Provider>
  )
}
