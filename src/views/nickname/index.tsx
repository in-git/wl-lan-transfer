import { useEffect, useRef, useState } from 'react'
import { open as pickDirectory } from '@tauri-apps/plugin-dialog'
import { Shuffle } from 'lucide-react'
import { IconFolder, IconLogo } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { Card } from '../../components/ui/card'
import { randomNickname } from '../../lib/randomNickname'
import { useLang, useT } from '../../i18n'

interface NicknameViewProps {
  initialNickname: string
  initialDownloadDir: string
  busy: boolean
  configReady: boolean
  onSubmit: (nickname: string, downloadDir: string) => void
}

export default function NicknameView({
  initialNickname,
  initialDownloadDir,
  busy,
  configReady,
  onSubmit,
}: NicknameViewProps) {
  const t = useT()
  const [lang, setLang] = useLang()
  const [nickname, setNickname] = useState(() =>
    initialNickname.trim() ? initialNickname : randomNickname(),
  )
  const [downloadDir, setDownloadDir] = useState(initialDownloadDir)
  const edited = useRef(false)

  useEffect(() => {
    if (!edited.current && initialNickname.trim()) setNickname(initialNickname)
  }, [initialNickname])

  const rerollNickname = () => {
    edited.current = true
    setNickname((current) => randomNickname(current))
  }

  useEffect(() => {
    setDownloadDir(initialDownloadDir)
  }, [initialDownloadDir])

  const chooseFolder = async () => {
    try {
      const selected = await pickDirectory({
        directory: true,
        multiple: false,
        title: t('nickname.pickFolder'),
      })
      if (typeof selected === 'string') setDownloadDir(selected)
    } catch {
      // 用户取消选择时保持原值
    }
  }

  const submit = () => {
    const name = nickname.trim()
    const dir = downloadDir.trim()
    if (!name || !dir || busy) return
    onSubmit(name, dir)
  }

  return (
    <div className="nickname-screen flex-1 w-full min-h-0">
      <div className="nickname-orb orb-a" />
      <div className="nickname-orb orb-b" />
      <Card className="nickname-card">
        <div className="nickname-lang" role="group" aria-label={t('settings.language')}>
          <button
            type="button"
            className={lang === 'zh-CN' ? 'active' : ''}
            aria-pressed={lang === 'zh-CN'}
            onClick={() => setLang('zh-CN')}
          >
            简体中文
          </button>
          <button
            type="button"
            className={lang === 'en-US' ? 'active' : ''}
            aria-pressed={lang === 'en-US'}
            onClick={() => setLang('en-US')}
          >
            English
          </button>
        </div>
        <div className="nickname-logo">
          <IconLogo size={60} />
        </div>
        <h1>{t('app.name')}</h1>
        <p className="nickname-sub">
          {configReady ? t('nickname.subtitle') : t('nickname.readingConfig')}
        </p>

        <form
          className="nickname-form"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <label className="field-label" htmlFor="nickname">
            {t('nickname.label')}
          </label>
          <div className="nickname-input-wrap">
            <Input
              id="nickname"
              autoFocus
              maxLength={16}
              value={nickname}
              placeholder={t('nickname.placeholder')}
              className="with-action"
              onChange={(event) => {
                edited.current = true
                setNickname(event.target.value)
              }}
            />
            <button
              type="button"
              className="nickname-random-btn"
              title={t('nickname.reroll')}
              aria-label={t('nickname.reroll')}
              onClick={rerollNickname}
            >
              <Shuffle size={15} />
            </button>
          </div>

          <label className="field-label" htmlFor="download-dir">
            {t('nickname.directory')}
          </label>
          <div className="setup-dir-row">
            <Input
              id="download-dir"
              value={downloadDir}
              placeholder={t('nickname.directoryPlaceholder')}
              onChange={(event) => setDownloadDir(event.target.value)}
            />
            <Button variant="outline" size="icon" title={t('nickname.chooseFolder')} onClick={() => void chooseFolder()}>
              <IconFolder size={17} />
            </Button>
          </div>
          <Button className="primary-btn" type="submit" disabled={!nickname.trim() || !downloadDir.trim() || busy}>
            {busy ? t('nickname.starting') : t('nickname.enter')}
          </Button>
        </form>
      </Card>
    </div>
  )
}
