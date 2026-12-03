import { useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { open as pickDirectory } from '@tauri-apps/plugin-dialog'
import { Bell, HardDrive, Settings2, X } from 'lucide-react'
import { Button } from './ui/button'
import { Card } from './ui/card'
import { Input } from './ui/input'
import { Separator } from './ui/separator'
import { Switch } from './ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'
import { IconCheck, IconCopy, IconFolder } from './Icons'
import { isSoundEnabled, setSoundEnabled } from '../lib/sound'

const SWIFTUI_SMOOTH = { type: 'spring' as const, stiffness: 300, damping: 20 }
const isAndroid = /Android/i.test(navigator.userAgent)

type PageKey = 'general' | 'notification' | 'storage'

const NAV: { key: PageKey; label: string; icon: typeof Settings2 }[] = [
  { key: 'general', label: '通用', icon: Settings2 },
  { key: 'notification', label: '消息通知', icon: Bell },
  { key: 'storage', label: '存储管理', icon: HardDrive },
]

const TITLES: Record<PageKey, string> = {
  general: '通用',
  notification: '消息通知',
  storage: '存储管理',
}

interface SettingsSheetProps {
  open: boolean
  nickname: string
  deviceCode: string
  downloadDir: string
  onClose: () => void
  onSave: (path: string, nickname: string) => Promise<void>
  onOpenDir: () => void
}

export default function SettingsSheet({
  open,
  nickname,
  deviceCode,
  downloadDir,
  onClose,
  onSave,
  onOpenDir,
}: SettingsSheetProps) {
  const [page, setPage] = useState<PageKey>('general')
  const [path, setPath] = useState(downloadDir)
  const [name, setName] = useState(nickname)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [sound, setSound] = useState(isSoundEnabled)

  useEffect(() => {
    if (open) {
      setPath(downloadDir)
      setName(nickname)
      setError('')
      setCopied(false)
      setSound(isSoundEnabled())
    }
  }, [open, downloadDir, nickname])

  useEffect(() => {
    if (!open) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  const chooseFolder = async () => {
    try {
      const selected = await pickDirectory({
        directory: true,
        multiple: false,
        title: '选择接收文件夹',
      })
      if (typeof selected === 'string') {
        setPath(selected)
        setError('')
      }
    } catch (err) {
      setError(String(err))
    }
  }

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(deviceCode)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    } catch {
      setError('复制失败，请手动选择设备码')
    }
  }

  const save = async () => {
    if (!name.trim()) {
      setError('昵称不能为空')
      setPage('general')
      return
    }
    if (name.trim().length > 16) {
      setError('昵称最多 16 个字符')
      setPage('general')
      return
    }
    if (!path.trim()) {
      setError('请填写接收目录')
      setPage('storage')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave(path.trim(), name.trim())
      onClose()
    } catch (err) {
      setError(String(err))
    } finally {
      setSaving(false)
    }
  }

  const row = (label: string, hint: string, control: ReactNode) => (
    <div className="settings-row">
      <div className="settings-row-copy">
        <div className="settings-row-title">{label}</div>
        <div className="settings-row-hint">{hint}</div>
      </div>
      <div className="settings-row-control">{control}</div>
    </div>
  )

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="settings-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={SWIFTUI_SMOOTH}
        >
          <motion.section
            className="settings-page"
            role="dialog"
            aria-modal="true"
            aria-label="设置"
            initial={{ y: -20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -20, opacity: 0 }}
            transition={SWIFTUI_SMOOTH}
          >
            <aside className="settings-nav">
              <div className="settings-nav-title">设置</div>
              <nav>
                {NAV.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    className={`settings-nav-item${page === key ? ' active' : ''}`}
                    onClick={() => setPage(key)}
                  >
                    <Icon size={17} />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>
            </aside>

            <div className="settings-main">
              <header className="settings-page-head">
                <h1>{TITLES[page]}</h1>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label="关闭设置" onClick={onClose}>
                      <X size={18} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>关闭</TooltipContent>
                </Tooltip>
              </header>

              <div className="settings-page-body">
                {page === 'general' && (
                  <>
                    <h2 className="settings-section-title">隐私</h2>
                    <Card className="settings-card">
                      {row(
                        '显示昵称',
                        '局域网内的其他设备会看到这个名字',
                        <Input
                          className="w-52"
                          value={name}
                          maxLength={16}
                          aria-label="显示昵称"
                          onChange={(event) => setName(event.target.value)}
                        />,
                      )}
                      <Separator />
                      {row(
                        '本机设备码',
                        '用于确认和区分局域网中的不同设备',
                        <div className="settings-inline">
                          <code className="device-code">{deviceCode}</code>
                          <Button variant="outline" size="sm" onClick={() => void copyCode()}>
                            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                            {copied ? '已复制' : '复制'}
                          </Button>
                        </div>,
                      )}
                      <Separator />
                      {row(
                        '启动方式',
                        '已设置昵称时自动进入主界面',
                        <span className="settings-readonly">自动进入</span>,
                      )}
                    </Card>
                  </>
                )}

                {page === 'notification' && (
                  <>
                    <h2 className="settings-section-title">消息提醒</h2>
                    <Card className="settings-card">
                      {row(
                        '消息声音',
                        '收到其他设备消息时播放轻柔提示音',
                        <Switch
                          checked={sound}
                          onCheckedChange={(value) => {
                            setSound(value)
                            setSoundEnabled(value)
                          }}
                        />,
                      )}
                      <Separator />
                      {row(
                        '任务栏提醒',
                        '窗口未聚焦时闪烁任务栏图标',
                        <span className="settings-readonly">已启用</span>,
                      )}
                    </Card>
                  </>
                )}

                {page === 'storage' && (
                  <>
                    <h2 className="settings-section-title">存储管理</h2>
                    <Card className="settings-card">
                      {row(
                        '上传文件保存位置',
                        '对方发送的文件会保存到这里，修改后立即生效',
                        <div className="settings-inline">
                          <Input
                            className="w-72"
                            value={path}
                            spellCheck={false}
                            aria-label="上传文件保存位置"
                            onChange={(event) => setPath(event.target.value)}
                          />
                          {!isAndroid && (
                            <Button variant="outline" size="sm" onClick={() => void chooseFolder()}>
                              <IconFolder size={14} />
                              选择
                            </Button>
                          )}
                        </div>,
                      )}
                      <Separator />
                      {row(
                        '打开接收目录',
                        '在系统文件管理器中查看已接收的文件',
                        <Button variant="outline" size="sm" onClick={onOpenDir}>
                          打开
                        </Button>,
                      )}
                    </Card>
                  </>
                )}

                {error && <div className="settings-error">{error}</div>}
              </div>

              <footer className="settings-page-footer">
                <Button variant="outline" onClick={onClose}>
                  取消
                </Button>
                <Button disabled={saving} onClick={() => void save()}>
                  {saving ? '保存中…' : '应用'}
                </Button>
              </footer>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
