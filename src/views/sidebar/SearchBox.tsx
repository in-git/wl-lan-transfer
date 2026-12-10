import { useEffect, useMemo, useRef, useState } from 'react'
import { IconSearch } from '../../components/Icons'
import { deviceCode } from '../../lib/device'
import { useT } from '../../i18n'
import type { Peer, ShadowPeer, TrustedPeer } from '../../types'
import type { DeviceSection } from './DeviceSections'

export interface SearchResult {
  id: string
  name: string
  detail: string
  section: DeviceSection
}

interface SearchBoxProps {
  /** 搜索关键字受控于父组件：设备分区列表也需要按关键字过滤 */
  keyword: string
  onKeywordChange: (value: string) => void
  activePeerId: string | null
  onlineDevices: Peer[]
  trustedPeers: TrustedPeer[]
  orderedShadowPeers: ShadowPeer[]
  offline: { id: string; name: string }[]
  aliases: Record<string, string>
  /** 点击搜索结果：父组件负责展开对应分区并进入会话 */
  onSelectResult: (result: SearchResult) => void
}

/** 侧边栏搜索框：覆盖影分身、信任设备、在线与离线设备的下拉搜索 */
export default function SearchBox({
  keyword,
  onKeywordChange,
  activePeerId,
  onlineDevices,
  trustedPeers,
  orderedShadowPeers,
  offline,
  aliases,
  onSelectResult,
}: SearchBoxProps) {
  const t = useT()
  const [searchOpen, setSearchOpen] = useState(false)
  const searchBoxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handler = (event: PointerEvent) => {
      if (!searchBoxRef.current?.contains(event.target as Node)) setSearchOpen(false)
    }
    document.addEventListener('pointerdown', handler)
    return () => document.removeEventListener('pointerdown', handler)
  }, [])

  const trustedIds = useMemo(
    () => new Set(trustedPeers.map((peer) => peer.id)),
    [trustedPeers],
  )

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

  const selectResult = (result: SearchResult) => {
    onKeywordChange('')
    setSearchOpen(false)
    onSelectResult(result)
  }

  return (
    <div className="search-box" ref={searchBoxRef}>
      <IconSearch size={15} />
      <input
        value={keyword}
        placeholder={t('sidebar.searchPlaceholder')}
        onFocus={() => setSearchOpen(true)}
        onChange={(event) => {
          onKeywordChange(event.target.value)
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
                onClick={() => selectResult(result)}
              >
                <span className="search-result-name">{result.name}</span>
                <span className="search-result-detail">{result.detail}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
