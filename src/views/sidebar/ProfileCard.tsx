import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import Avatar from '../../components/Avatar'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { useT } from '../../i18n'
import { deviceCode } from '../../lib/device'
import type { SelfInfo } from '../../types'

/** 侧边栏本机资料卡：昵称 / 地址 / 设备码，点击复制 */
export default function ProfileCard({ self }: { self: SelfInfo }) {
  const t = useT()
  const [copiedField, setCopiedField] = useState<'name' | 'addr' | 'code' | null>(null)
  const copyTimerRef = useRef<number | null>(null)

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

  const myCode = deviceCode(self.id)

  return (
    <div className="profile">
      <Avatar name={self.nickname} size={48} status="online" platform="windows" />
      <div className="profile-main">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="profile-name profile-copyable"
              onClick={() => void copyProfileField('name', self.nickname)}
            >
              <span className="profile-copy-text">{self.nickname}</span>
              <span className={`profile-copy-icon${copiedField === 'name' ? ' copied' : ''}`}>
                {copiedField === 'name' ? <Check size={12} /> : <Copy size={12} />}
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>{copiedField === 'name' ? t('common.copied') : self.nickname}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="profile-sub profile-copyable"
              onClick={() => void copyProfileField('addr', `${self.ip}:${self.httpPort}`)}
            >
              <span className="profile-sub-text">
                {t('sidebar.onlineStatus', { address: `${self.ip}:${self.httpPort}` })}
              </span>
              <span className={`profile-copy-icon${copiedField === 'addr' ? ' copied' : ''}`}>
                {copiedField === 'addr' ? <Check size={12} /> : <Copy size={12} />}
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {copiedField === 'addr' ? t('common.copied') : `${self.ip}:${self.httpPort}`}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="profile-code profile-copyable"
              onClick={() => void copyProfileField('code', myCode)}
            >
              <span className="profile-code-label">{t('sidebar.deviceCode')}</span>
              <code className="device-chip">{myCode}</code>
              <span className={`profile-copy-icon${copiedField === 'code' ? ' copied' : ''}`}>
                {copiedField === 'code' ? <Check size={12} /> : <Copy size={12} />}
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>{copiedField === 'code' ? t('common.copied') : myCode}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}
