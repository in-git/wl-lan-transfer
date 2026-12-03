import { useMemo, useState } from 'react'
import Avatar from './Avatar'
import { IconRefresh, IconSearch } from './Icons'
import type { Peer, SelfInfo } from '../types'

interface SidebarProps {
  self: SelfInfo
  peers: Peer[]
  offline: { id: string; name: string }[]
  activePeerId: string | null
  unread: Record<string, number>
  onOpen: (peerId: string) => void
  onRefresh: () => void
}

export default function Sidebar({
  self,
  peers,
  offline,
  activePeerId,
  unread,
  onOpen,
  onRefresh,
}: SidebarProps) {
  const [keyword, setKeyword] = useState('')

  const filteredPeers = useMemo(() => {
    const key = keyword.trim().toLowerCase()
    if (!key) return peers
    return peers.filter(
      (peer) =>
        peer.nickname.toLowerCase().includes(key) || peer.ip.toLowerCase().includes(key),
    )
  }, [peers, keyword])

  const filteredOffline = useMemo(() => {
    const key = keyword.trim().toLowerCase()
    if (!key) return offline
    return offline.filter(
      (item) => item.name.toLowerCase().includes(key) || item.id.toLowerCase().includes(key),
    )
  }, [offline, keyword])

  return (
    <aside className="sidebar">
      <div className="profile">
        <Avatar name={self.nickname} size={46} status="online" />
        <div className="profile-main">
          <div className="profile-name">{self.nickname}</div>
          <div className="profile-sub">
            <span className="online-dot" />
            在线 · {self.ip}
          </div>
        </div>
      </div>

      <div className="search-box">
        <IconSearch size={15} />
        <input
          value={keyword}
          placeholder="搜索设备昵称或 IP"
          onChange={(event) => setKeyword(event.target.value)}
        />
      </div>

      <div className="section-head">
        <span>
          在线设备 <em>{peers.length}</em>
        </span>
        <button className="mini-btn" title="重新扫描" onClick={onRefresh}>
          <IconRefresh size={14} />
        </button>
      </div>

      <div className="peer-list">
        {filteredPeers.map((peer) => {
          const count = unread[peer.id] ?? 0
          return (
            <div
              key={peer.id}
              className={`peer-item ${activePeerId === peer.id ? 'active' : ''}`}
              onClick={() => onOpen(peer.id)}
              onDoubleClick={() => onOpen(peer.id)}
            >
              <Avatar name={peer.nickname} size={42} status="online" />
              <div className="peer-info">
                <div className="peer-name-row">
                  <span className="peer-name">{peer.nickname}</span>
                  {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                </div>
                <div className="peer-sub">
                  <span className="online-dot" />
                  {peer.ip}
                </div>
              </div>
            </div>
          )
        })}

        {filteredPeers.length === 0 && peers.length === 0 && (
          <div className="list-hint">正在扫描局域网设备…</div>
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
                  onClick={() => onOpen(item.id)}
                  onDoubleClick={() => onOpen(item.id)}
                >
                  <Avatar name={item.name} size={42} status="offline" />
                  <div className="peer-info">
                    <div className="peer-name-row">
                      <span className="peer-name">{item.name}</span>
                      {count > 0 && <span className="badge">{count > 99 ? '99+' : count}</span>}
                    </div>
                    <div className="peer-sub">离线 · 仅可查看历史</div>
                  </div>
                </div>
              )
            })}
          </>
        )}
      </div>
    </aside>
  )
}
