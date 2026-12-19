import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { ShieldCheck } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { buildOfflineConversations, groupHistory } from '../../lib/conversations'
import { loadDeviceAliases } from '../../lib/deviceAliases'
import { loadShadowPeers } from '../../lib/shadowPeers'
import type { Peer, ShadowPeer, TrustedPeer } from '../../types'

type TabKey = 'all' | 'shadow' | 'trusted' | 'stranger'
type DeviceGroup = Exclude<TabKey, 'all'>

interface PanelDevice {
  id: string
  name: string
  online: boolean
  platform?: string
  level: number
  group: DeviceGroup
}

interface LayoutRect {
  left: number
  top: number
  right: number
  bottom: number
}

const SCROLL_SPEED = 720

function inferPlatform(id: string): string {
  return /^\d{6,12}$/.test(id) ? 'android' : 'windows'
}

/** Windows 桌面右下角拖拽面板：顶部 tabbar + 设备网格，悬停 tabbar 自动展开 */
export default function DragPanel() {
  const t = useT()
  const [peers, setPeers] = useState<Peer[]>([])
  const [trustedPeers, setTrustedPeers] = useState<TrustedPeer[]>([])
  const [offline, setOffline] = useState<{ id: string; name: string }[]>([])
  const [shadowPeers, setShadowPeers] = useState<ShadowPeer[]>(() => loadShadowPeers())
  const [aliases, setAliases] = useState<Record<string, string>>(() => loadDeviceAliases())
  const [activeTab, setActiveTab] = useState<TabKey>('all')
  const [open, setOpen] = useState(false)
  const [hoverPeerId, setHoverPeerId] = useState<string | null>(null)
  const [scrolling, setScrolling] = useState(false)

  const tabbarRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef(new Map<string, HTMLDivElement>())
  const reportRaf = useRef<number | null>(null)

  const setItemRef = useCallback((id: string, node: HTMLDivElement | null) => {
    if (node) itemRefs.current.set(id, node)
    else itemRefs.current.delete(id)
  }, [])

  const refresh = useCallback(async () => {
    setAliases(loadDeviceAliases())
    setShadowPeers(loadShadowPeers())
    try {
      const [nextPeers, nextTrusted, history] = await Promise.all([
        api.getPeers(),
        api.getTrustedPeers(),
        api.getHistorySummaries(),
      ])
      setPeers(nextPeers)
      setTrustedPeers(nextTrusted)
      setOffline(buildOfflineConversations(nextPeers, groupHistory(history)))
    } catch {
      // 后端暂不可用时保留上一次的设备数据
    }
  }, [])

  useEffect(() => {
    let disposed = false
    const disposers: Array<() => void> = []
    const register = <T,>(name: string, handler: (payload: T) => void) => {
      listen<T>(name, (event) => handler(event.payload))
        .then((unlisten) => {
          if (disposed) unlisten()
          else disposers.push(unlisten)
        })
        .catch(() => {})
    }

    void refresh()
    register<number>('drag-panel-show', () => {
      setActiveTab('all')
      setOpen(false)
      setHoverPeerId(null)
      setScrolling(false)
      void refresh()
    })
    register<boolean>('drag-panel-open', (value) => setOpen(Boolean(value)))
    register<{ peerId?: string | null } | null>('drag-panel-hover', (payload) =>
      setHoverPeerId(payload?.peerId ?? null),
    )
    register<boolean>('drag-panel-scroll', (value) => setScrolling(Boolean(value)))
    register<{ event: string; payload: unknown }>('lan-event', (event) => {
      const name = event?.event
      if (!name) return
      if (
        name === 'peers-updated' ||
        name === 'trust-result' ||
        name === 'trust-revoked' ||
        name === 'trust-request'
      ) {
        void refresh()
      }
    })

    return () => {
      disposed = true
      disposers.forEach((dispose) => dispose())
    }
  }, [refresh])

  const onlineById = useMemo(() => new Map(peers.map((peer) => [peer.id, peer])), [peers])
  const trustedIds = useMemo(
    () => new Set(trustedPeers.map((peer) => peer.id)),
    [trustedPeers],
  )
  const shadowIds = useMemo(() => new Set(shadowPeers.map((peer) => peer.id)), [shadowPeers])

  const shadowItems = useMemo<PanelDevice[]>(() => {
    const ordered = [
      ...shadowPeers.filter((peer) => peer.pinned),
      ...shadowPeers.filter((peer) => !peer.pinned),
    ]
    return ordered.map((peer, index) => ({
      id: peer.id,
      name: aliases[peer.id] || peer.name || t('sidebar.shadowName', { n: index + 1 }),
      online: true,
      platform: 'windows',
      level: 0,
      group: 'shadow',
    }))
  }, [shadowPeers, aliases, t])

  const trustedItems = useMemo<PanelDevice[]>(
    () =>
      [...trustedPeers]
        .sort(
          (a, b) =>
            Number(onlineById.has(b.id)) - Number(onlineById.has(a.id)) || b.level - a.level,
        )
        .map((peer) => {
          const online = onlineById.get(peer.id)
          return {
            id: peer.id,
            name: aliases[peer.id] || online?.nickname || peer.nickname,
            online: Boolean(online),
            platform: online?.platform,
            level: peer.level,
            group: 'trusted',
          }
        }),
    [trustedPeers, onlineById, aliases],
  )

  const strangerItems = useMemo<PanelDevice[]>(() => {
    const onlineItems = peers
      .filter((peer) => !trustedIds.has(peer.id) && !shadowIds.has(peer.id))
      .map<PanelDevice>((peer) => ({
        id: peer.id,
        name: aliases[peer.id] || peer.nickname,
        online: true,
        platform: peer.platform,
        level: 0,
        group: 'stranger',
      }))
    const offlineItems = offline
      .filter((item) => !trustedIds.has(item.id) && !shadowIds.has(item.id))
      .map<PanelDevice>((item) => ({
        id: item.id,
        name: aliases[item.id] || item.name,
        online: false,
        level: 0,
        group: 'stranger',
      }))
    return [...onlineItems, ...offlineItems]
  }, [peers, offline, trustedIds, shadowIds, aliases])

  const allItems = useMemo(
    () => [...shadowItems, ...trustedItems, ...strangerItems],
    [shadowItems, trustedItems, strangerItems],
  )

  const visibleItems = useMemo(() => {
    if (activeTab === 'shadow') return shadowItems
    if (activeTab === 'trusted') return trustedItems
    if (activeTab === 'stranger') return strangerItems
    return allItems
  }, [activeTab, allItems, shadowItems, trustedItems, strangerItems])

  const tabs: Array<{ key: TabKey; label: string }> = useMemo(
    () => [
      { key: 'all', label: t('devicePicker.all') },
      { key: 'shadow', label: t('sidebar.shadowDevices') },
      { key: 'trusted', label: t('sidebar.trustedDevices', { count: trustedItems.length }) },
      { key: 'stranger', label: t('sidebar.strangerDevices', { count: strangerItems.length }) },
    ],
    [t, trustedItems.length, strangerItems.length],
  )

  const reportLayout = useCallback(() => {
    const scale = window.devicePixelRatio || 1
    const toRect = (element: Element | null): LayoutRect | null => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return {
        left: rect.left * scale,
        top: rect.top * scale,
        right: rect.right * scale,
        bottom: rect.bottom * scale,
      }
    }
    const tabbar = toRect(tabbarRef.current)
    const list = open ? toRect(listRef.current) : null
    const items: Array<LayoutRect & { id: string }> = []
    const listElement = listRef.current
    if (open && listElement) {
      const listRect = listElement.getBoundingClientRect()
      itemRefs.current.forEach((node, id) => {
        if (!node.isConnected) return
        const rect = node.getBoundingClientRect()
        const top = Math.max(rect.top, listRect.top)
        const bottom = Math.min(rect.bottom, listRect.bottom)
        if (bottom <= top) return
        items.push({
          id,
          left: Math.max(rect.left, listRect.left) * scale,
          top: top * scale,
          right: Math.min(rect.right, listRect.right) * scale,
          bottom: bottom * scale,
        })
      })
    }
    void invoke('set_drag_panel_layout', { tabbar, list, items, scale }).catch(() => {})
  }, [open])

  const scheduleReport = useCallback(() => {
    if (reportRaf.current !== null) return
    reportRaf.current = requestAnimationFrame(() => {
      reportRaf.current = null
      reportLayout()
    })
  }, [reportLayout])

  useLayoutEffect(() => {
    scheduleReport()
  }, [open, activeTab, visibleItems, scheduleReport])

  useEffect(() => {
    const observer = new ResizeObserver(() => scheduleReport())
    if (tabbarRef.current) observer.observe(tabbarRef.current)
    if (listRef.current) observer.observe(listRef.current)
    window.addEventListener('resize', scheduleReport)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', scheduleReport)
    }
  }, [open, scheduleReport])

  useEffect(() => {
    return () => {
      if (reportRaf.current !== null) cancelAnimationFrame(reportRaf.current)
    }
  }, [])

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [activeTab])

  useEffect(() => {
    if (!open || !scrolling) return
    let raf = 0
    let last = 0
    const step = (now: number) => {
      const element = listRef.current
      if (element) {
        if (!last) last = now
        const delta = Math.min(0.05, Math.max(0, (now - last) / 1000))
        last = now
        const max = element.scrollHeight - element.clientHeight
        if (element.scrollTop < max) {
          element.scrollTop = Math.min(max, element.scrollTop + SCROLL_SPEED * delta)
        }
      }
      raf = requestAnimationFrame(step)
    }
    // 短暂停留后再滚动，避免仅经过底部区域时误触发
    const timer = window.setTimeout(() => {
      raf = requestAnimationFrame(step)
    }, 220)
    return () => {
      window.clearTimeout(timer)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [open, scrolling])

  return (
    <div className="drag-panel-shell">
      <div className={`drag-panel-card${open ? ' is-open' : ''}`}>
        <div className="drag-panel-tabs" ref={tabbarRef} role="tablist">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              className={`drag-panel-tab${activeTab === tab.key ? ' active' : ''}`}
              onClick={() => setActiveTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        {open && (
          <div className="drag-panel-list" ref={listRef} role="list" onScroll={scheduleReport}>
            {visibleItems.map((item) => (
              <div
                key={item.id}
                ref={(node) => setItemRef(item.id, node)}
                role="listitem"
                data-peer-id={item.id}
                className={`drag-panel-device${item.online ? '' : ' offline'}${
                  hoverPeerId === item.id ? ' is-hover' : ''
                }`}
              >
                <span className="drag-panel-avatar">
                  <Avatar
                    name={item.name}
                    size={34}
                    status={item.online ? 'online' : 'offline'}
                    platform={item.platform ?? inferPlatform(item.id)}
                  />
                  {item.level > 0 && (
                    <span className="drag-panel-level" aria-hidden="true">
                      <ShieldCheck size={11} strokeWidth={2.2} />
                    </span>
                  )}
                </span>
                <span className="drag-panel-name" title={item.name}>
                  {item.name}
                </span>
              </div>
            ))}
            {visibleItems.length === 0 && (
              <div className="drag-panel-empty">{t('devicePicker.empty')}</div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
