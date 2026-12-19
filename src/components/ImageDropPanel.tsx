import { useEffect, useMemo, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import Avatar from './Avatar'
import { api } from '../lib/api'
import { useT } from '../i18n'
import type { Peer, ShadowPeer, TrustedPeer } from '../types'

interface DropPanelItem {
  id: string
  name: string
  online: boolean
  platform?: string
  shadow?: boolean
}

interface ImageDropPanelProps {
  peers: Peer[]
  trustedPeers: TrustedPeer[]
  offline: { id: string; name: string }[]
  shadowPeers: ShadowPeer[]
  aliases: Record<string, string>
  activePeerId?: string | null
  hoverPeerId?: string | null
}

/** 拖拽图片时出现在右下角的放置面板：左侧选设备，右侧为放置区 */
export default function ImageDropPanel({
  peers,
  trustedPeers,
  offline,
  shadowPeers,
  aliases,
  activePeerId,
  hoverPeerId,
}: ImageDropPanelProps) {
  const t = useT()

  useEffect(() => {
    void api.dragDebugLog('ImageDropPanel mounted')
    return () => {
      void api.dragDebugLog('ImageDropPanel unmounted')
    }
  }, [])

  const items = useMemo<DropPanelItem[]>(() => {
    const onlineById = new Map(peers.map((peer) => [peer.id, peer]))
    const trustedIds = new Set(trustedPeers.map((peer) => peer.id))
    const shadowIds = new Set(shadowPeers.map((peer) => peer.id))

    const orderedShadow = [
      ...shadowPeers.filter((peer) => peer.pinned),
      ...shadowPeers.filter((peer) => !peer.pinned),
    ]
    const shadowItems: DropPanelItem[] = orderedShadow.map((peer, index) => ({
      id: peer.id,
      name: aliases[peer.id] || peer.name || t('sidebar.shadowName', { n: index + 1 }),
      online: true,
      shadow: true,
    }))

    const trustedItems: DropPanelItem[] = [...trustedPeers]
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
        }
      })

    const strangerOnline: DropPanelItem[] = peers
      .filter((peer) => !trustedIds.has(peer.id) && !shadowIds.has(peer.id))
      .map((peer) => ({
        id: peer.id,
        name: aliases[peer.id] || peer.nickname,
        online: true,
        platform: peer.platform,
      }))
    const strangerOffline: DropPanelItem[] = offline
      .filter((item) => !trustedIds.has(item.id) && !shadowIds.has(item.id))
      .map((item) => ({
        id: item.id,
        name: aliases[item.id] || item.name,
        online: false,
      }))

    return [...shadowItems, ...trustedItems, ...strangerOnline, ...strangerOffline]
  }, [peers, trustedPeers, offline, shadowPeers, aliases, t])

  const preferredId = useMemo(() => {
    if (activePeerId && items.some((item) => item.id === activePeerId)) return activePeerId
    return items.find((item) => item.online)?.id ?? items[0]?.id ?? null
  }, [items, activePeerId])

  const [selectedId, setSelectedId] = useState<string | null>(preferredId)

  useEffect(() => {
    if (selectedId && items.some((item) => item.id === selectedId)) return
    setSelectedId(preferredId)
  }, [items, preferredId, selectedId])

  const hoverItem = hoverPeerId ? items.find((item) => item.id === hoverPeerId) : undefined
  const selectedItem = items.find((item) => item.id === selectedId) ?? hoverItem ?? items[0]
  const targetId = selectedItem?.id ?? null
  const stageTarget = hoverItem ?? selectedItem
  const stageHovered = Boolean(targetId && hoverPeerId === targetId)

  return (
    <aside className="image-drop-panel" aria-label={t('imageDrop.region')}>
      <div className="image-drop-devices" role="listbox" aria-label={t('imageDrop.region')}>
        {items.map((item) => {
          const hovered = hoverPeerId === item.id
          const selected = item.id === selectedId
          return (
            <div
              key={item.id}
              role="option"
              aria-selected={selected}
              data-drop-peer-id={item.id}
              className={`image-drop-device${selected ? ' is-selected' : ''}${hovered ? ' is-hover' : ''}${item.online ? '' : ' offline'}`}
              onClick={() => setSelectedId(item.id)}
            >
              <Avatar
                name={item.name}
                size={28}
                status={item.online ? 'online' : 'offline'}
                platform={item.platform ?? (/^\d{6,12}$/.test(item.id) ? 'android' : 'windows')}
              />
              <span className="image-drop-device-name" title={item.name}>
                {item.name}
              </span>
            </div>
          )
        })}
        {items.length === 0 && (
          <div className="image-drop-empty">{t('devicePicker.empty')}</div>
        )}
      </div>
      <div
        className={`image-drop-stage${targetId ? '' : ' is-disabled'}${stageHovered ? ' is-hover' : ''}`}
        data-drop-peer-id={targetId ?? undefined}
      >
        <ImagePlus size={30} strokeWidth={1.6} aria-hidden="true" />
        <span className="image-drop-stage-hint">{t('imageDrop.hint')}</span>
        {stageTarget && (
          <span className="image-drop-stage-target" title={stageTarget.name}>
            {stageTarget.name}
          </span>
        )}
      </div>
    </aside>
  )
}
