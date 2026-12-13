import type {
  Dispatch,
  DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  SetStateAction,
} from 'react'
import {
  ChevronDown,
  FolderOpen,
  Monitor,
  PencilLine,
  Pin,
  PinOff,
  Plus,
  Shield,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from 'lucide-react'
import { MotionConfig, Reorder } from 'framer-motion'
import Avatar from '../../components/Avatar'
import { PeerTransferAnimation, RemoteControlAnimation } from '../../components/animations'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { IconRefresh } from '../../components/Icons'
import { deviceCode } from '../../lib/device'
import { useT } from '../../i18n'
import type { Peer, ShadowPeer, TrustedPeer } from '../../types'
import { EntryIcon, TrustBadge } from './TrustBadge'
import { PeerRow, type MenuAction } from './PeerRow'

/** 侧边栏设备所属分区 */
export type DeviceSection = 'shadow' | 'trusted' | 'stranger'

/** 陌生设备条目：在线设备带地址，离线设备仅保留会话信息 */
export type StrangerDevice =
  | { id: string; name: string; online: true; ip: string; port: number; platform: string }
  | { id: string; name: string; online: false }

function inferPlatform(id: string): string {
  return /^\d{6,12}$/.test(id) ? 'android' : 'windows'
}

interface DeviceSectionsProps {
  openSection: DeviceSection | null
  setOpenSection: Dispatch<SetStateAction<DeviceSection | null>>
  onlineDevices: Peer[]
  unread: Record<string, number>
  aliases: Record<string, string>
  activePeerId: string | null
  externalDragPeerId?: string | null
  dropTargetId: string | null
  transferringIds: Set<string>
  /** 正在遥控本机、或本机正在遥控的设备 ID（远程控制会话双方） */
  remoteControlIds: Set<string>
  orderedShadowPeers: ShadowPeer[]
  orderedTrusted: TrustedPeer[]
  orderedStrangerDevices: StrangerDevice[]
  trustedOnlineCount: number
  trustedUnreadCount: number
  trustLevelOf: (peerId: string) => number
  openPeer: (peerId: string) => void
  openPeerOnKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>, peerId: string) => void
  beginReorder: () => void
  endReorder: () => void
  handleDragOver: (event: ReactDragEvent<HTMLDivElement>, peerId: string) => void
  handleDragLeave: (event: ReactDragEvent<HTMLDivElement>, peerId: string) => void
  handleDrop: (event: ReactDragEvent<HTMLDivElement>, peerId: string) => void
  handleDeviceReorder: (ids: string[]) => void
  handleShadowReorder: (ids: string[]) => void
  onCreateShadow: () => void
  onRefresh: () => void
  onToggleShadowPin: (peerId: string) => void
  openAliasEditor: (peerId: string, name: string) => void
  onStartAbsoluteTrust: (peerId: string, nickname: string) => void
  onSetTrust: (peerId: string, nickname: string, level: number) => void
  onOpenSharedFiles: (peerId: string) => void
  openDeleteTarget: (target: { id: string; name: string; level: number; shadow?: boolean }) => void
}

/** 侧边栏三个设备分区：影分身 / 信任设备 / 陌生设备 */
export default function DeviceSections({
  openSection,
  setOpenSection,
  onlineDevices,
  unread,
  aliases,
  activePeerId,
  externalDragPeerId,
  dropTargetId,
  transferringIds,
  remoteControlIds,
  orderedShadowPeers,
  orderedTrusted,
  orderedStrangerDevices,
  trustedOnlineCount,
  trustedUnreadCount,
  trustLevelOf,
  openPeer,
  openPeerOnKeyDown,
  beginReorder,
  endReorder,
  handleDragOver,
  handleDragLeave,
  handleDrop,
  handleDeviceReorder,
  handleShadowReorder,
  onCreateShadow,
  onRefresh,
  onToggleShadowPin,
  openAliasEditor,
  onStartAbsoluteTrust,
  onSetTrust,
  onOpenSharedFiles,
  openDeleteTarget,
}: DeviceSectionsProps) {
  const t = useT()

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
    ...(orderedShadowPeers.length > 1
      ? [
          { key: 'sep-delete', separator: true },
          {
            key: 'delete',
            icon: <Trash2 size={14} />,
            label: t('sidebar.shadowDelete'),
            destructive: true,
            onSelect: () => openDeleteTarget({ id: item.id, name, level: 0, shadow: true }),
          },
        ]
      : []),
  ]

  // 侧边栏拖拽重排的动效统一 0.2s（不含回弹）
  return (
    <MotionConfig reducedMotion="always" transition={{ duration: 0.2 }}>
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
              const actions = shadowMenuActions(item, name)
              return (
                <PeerRow
                  key={item.id}
                  id={item.id}
                  itemClassName="shadow-item"
                  active={activePeerId === item.id}
                  dropTarget={dropTargetId === item.id || externalDragPeerId === item.id}
                  unreadCount={unread[item.id] ?? 0}
                  actions={actions}
                  openPeer={() => openPeer(item.id)}
                  openPeerOnKeyDown={(event) => openPeerOnKeyDown(event, item.id)}
                  beginReorder={beginReorder}
                  endReorder={endReorder}
                  handleDragOver={(event) => handleDragOver(event, item.id)}
                  handleDragLeave={(event) => handleDragLeave(event, item.id)}
                  handleDrop={(event) => handleDrop(event, item.id)}
                >
                  <EntryIcon tone="shadow">
                    <Monitor size={18} />
                  </EntryIcon>
                  <div className="peer-info">
                    <div className="peer-name-row">
                      <span className="peer-name">{name}</span>
                    </div>
                  </div>
                </PeerRow>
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
              const actions = trustMenuActions(
                item.id,
                item.nickname,
                item.level,
                Boolean(online),
                !online,
              )
              return (
                <PeerRow
                  key={item.id}
                  id={item.id}
                  offline={!online}
                  active={activePeerId === item.id}
                  dropTarget={dropTargetId === item.id || externalDragPeerId === item.id}
                  unreadCount={unread[item.id] ?? 0}
                  actions={actions}
                  openPeer={() => openPeer(item.id)}
                  openPeerOnKeyDown={(event) => openPeerOnKeyDown(event, item.id)}
                  beginReorder={beginReorder}
                  endReorder={endReorder}
                  handleDragOver={(event) => handleDragOver(event, item.id)}
                  handleDragLeave={(event) => handleDragLeave(event, item.id)}
                  handleDrop={(event) => handleDrop(event, item.id)}
                >
                  {transferringIds.has(item.id) || remoteControlIds.has(item.id) ? (
                    <span className="inline-flex size-[42px] flex-none items-center justify-center rounded-full bg-primary">
                      <RemoteControlAnimation
                        role={transferringIds.has(item.id) ? 'controlled' : 'controller'}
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
                </PeerRow>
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
              const level = trustLevelOf(item.id)
              const actions = trustMenuActions(
                item.id,
                item.name,
                level,
                item.online,
                !item.online,
              )
              return (
                <PeerRow
                  key={item.id}
                  id={item.id}
                  offline={!item.online}
                  active={activePeerId === item.id}
                  dropTarget={dropTargetId === item.id || externalDragPeerId === item.id}
                  unreadCount={unread[item.id] ?? 0}
                  actions={actions}
                  openPeer={() => openPeer(item.id)}
                  openPeerOnKeyDown={(event) => openPeerOnKeyDown(event, item.id)}
                  beginReorder={beginReorder}
                  endReorder={endReorder}
                  handleDragOver={(event) => handleDragOver(event, item.id)}
                  handleDragLeave={(event) => handleDragLeave(event, item.id)}
                  handleDrop={(event) => handleDrop(event, item.id)}
                >
                  {item.online && transferringIds.has(item.id) ? (
                    <span className="inline-flex size-[42px] flex-none items-center justify-center rounded-full bg-primary">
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
                </PeerRow>
              )
            })}
            {orderedStrangerDevices.length === 0 && (
              <div className="list-hint">{t('devicePicker.empty')}</div>
            )}
          </Reorder.Group>
        )}
      </section>
    </MotionConfig>
  )
}
