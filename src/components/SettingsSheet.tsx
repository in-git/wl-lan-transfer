import { useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { open as pickDirectory } from '@tauri-apps/plugin-dialog'
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from '@tauri-apps/plugin-autostart'
import {
  Button,
  Card,
  CardBody,
  Divider,
  Input,
  Switch,
  Tooltip,
} from '@heroui/react'
import { Bell, HardDrive, Settings2, X } from 'lucide-react'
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

function SettingRow({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex min-h-[56px] items-center justify-between gap-4 px-4 py-2">
      <div className="min-w-0">
        <div className="text-sm font-medium text-foreground">{label}</div>
        {hint && <div className="mt-0.5 text-xs leading-5 text-[var(--label-2)]">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center justify-end">{children}</div>
    </div>
  )
}

function SettingsCard({ children }: { children: ReactNode }) {
  return (
    <Card
      shadow="none"
      radius="lg"
      className="border border-border bg-card text-foreground"
      classNames={{ base: 'settings-card' }}
    >
      <CardBody className="gap-0 p-0">{children}</CardBody>
    </Card>
  )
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
  const [autoStart, setAutoStart] = useState(false)
  const [initialAutoStart, setInitialAutoStart] = useState(false)

  useEffect(() => {
    if (open) {
      setPath(downloadDir)
      setName(nickname)
      setError('')
      setCopied(false)
      setSound(isSoundEnabled())
      isAutostartEnabled()
        .then((value) => {
          setAutoStart(value)
          setInitialAutoStart(value)
        })
        .catch(() => {
          setAutoStart(false)
          setInitialAutoStart(false)
        })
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
      if (autoStart !== initialAutoStart) {
        if (autoStart) await enableAutostart()
        else await disableAutostart()
        setInitialAutoStart(autoStart)
      }
      onClose()
    } catch (err) {
      setError(String(err))
    } finally {
      setSaving(false)
    }
  }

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
              <nav className="settings-nav-list" aria-label="设置分类">
                {NAV.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    className={`settings-nav-item${page === key ? ' active' : ''}`}
                    aria-current={page === key ? 'page' : undefined}
                    onClick={() => setPage(key)}
                  >
                    <span className="settings-nav-icon">
                      <Icon size={17} />
                    </span>
                    <span className="settings-nav-label">{label}</span>
                  </button>
                ))}
              </nav>
            </aside>

            <div className="settings-main">
              <header className="settings-page-head">
                <h1>{TITLES[page]}</h1>
                <Tooltip content="关闭" placement="left" size="sm">
                  <Button
                    isIconOnly
                    variant="light"
                    radius="md"
                    aria-label="关闭设置"
                    onPress={onClose}
                  >
                    <X size={18} />
                  </Button>
                </Tooltip>
              </header>

              <div className="settings-page-body">
                {page === 'general' && (
                  <>
                    <h2 className="settings-section-title">设备信息</h2>
                    <SettingsCard>
                      <SettingRow label="显示昵称" hint="局域网内的其他设备会看到这个名字">
                        <Input
                          aria-label="显示昵称"
                          size="sm"
                          radius="md"
                          variant="bordered"
                          className="w-52"
                          value={name}
                          maxLength={16}
                          onValueChange={setName}
                          classNames={{
                            inputWrapper: 'h-9 min-h-9 border-border bg-card',
                            input: 'text-sm',
                          }}
                        />
                      </SettingRow>
                      <Divider className="settings-divider" />
                      <SettingRow label="本机设备码" hint="用于确认和区分局域网中的不同设备">
                        <div className="flex items-center gap-2">
                          <code className="device-code">{deviceCode}</code>
                          <Button
                            size="sm"
                            variant="bordered"
                            radius="md"
                            className="settings-outline-btn"
                            onPress={() => void copyCode()}
                          >
                            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                            {copied ? '已复制' : '复制'}
                          </Button>
                        </div>
                      </SettingRow>
                      <Divider className="settings-divider" />
                      <SettingRow label="启动方式" hint="已设置昵称时自动进入主界面">
                        <span className="settings-readonly">自动进入</span>
                      </SettingRow>
                      {!isAndroid && (
                        <>
                          <Divider className="settings-divider" />
                          <SettingRow label="开机启动" hint="登录系统后自动运行应用">
                            <Switch
                              size="sm"
                              color="primary"
                              aria-label="开机启动"
                              isSelected={autoStart}
                              onValueChange={setAutoStart}
                            />
                          </SettingRow>
                        </>
                      )}
                    </SettingsCard>
                  </>
                )}

                {page === 'notification' && (
                  <>
                    <h2 className="settings-section-title">消息提醒</h2>
                    <SettingsCard>
                      <SettingRow label="消息声音" hint="收到其他设备消息时播放轻柔提示音">
                        <Switch
                          size="sm"
                          color="primary"
                          isSelected={sound}
                          onValueChange={(value) => {
                            setSound(value)
                            setSoundEnabled(value)
                          }}
                        />
                      </SettingRow>
                      <Divider className="settings-divider" />
                      <SettingRow label="任务栏提醒" hint="窗口未聚焦时闪烁任务栏图标">
                        <span className="settings-readonly">已启用</span>
                      </SettingRow>
                    </SettingsCard>
                  </>
                )}

                {page === 'storage' && (
                  <>
                    <h2 className="settings-section-title">存储管理</h2>
                    <SettingsCard>
                      <SettingRow
                        label="上传文件保存位置"
                        hint="对方发送的文件会保存到这里，修改后立即生效"
                      >
                        <div className="flex items-center gap-2">
                          <Input
                            aria-label="上传文件保存位置"
                            size="sm"
                            radius="md"
                            variant="bordered"
                            className="w-72"
                            value={path}
                            onValueChange={setPath}
                            classNames={{
                              inputWrapper: 'h-9 min-h-9 border-border bg-card',
                              input: 'text-sm',
                            }}
                          />
                          {!isAndroid && (
                            <Button
                              size="sm"
                              variant="bordered"
                              radius="md"
                              className="settings-outline-btn"
                              onPress={() => void chooseFolder()}
                            >
                              <IconFolder size={14} />
                              选择
                            </Button>
                          )}
                        </div>
                      </SettingRow>
                      <Divider className="settings-divider" />
                      <SettingRow label="打开接收目录" hint="在系统文件管理器中查看已接收的文件">
                        <Button
                          size="sm"
                          variant="bordered"
                          radius="md"
                          className="settings-outline-btn"
                          onPress={onOpenDir}
                        >
                          打开
                        </Button>
                      </SettingRow>
                    </SettingsCard>
                  </>
                )}

                {error && <div className="settings-error">{error}</div>}
              </div>

              <footer className="settings-page-footer">
                <Button
                  variant="bordered"
                  radius="md"
                  className="settings-footer-btn settings-outline-btn"
                  onPress={onClose}
                >
                  取消
                </Button>
                <Button
                  color="primary"
                  radius="md"
                  isLoading={saving}
                  className="settings-footer-btn settings-apply-btn"
                  onPress={() => void save()}
                >
                  应用
                </Button>
              </footer>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
