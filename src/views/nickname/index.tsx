import { useEffect, useRef, useState } from 'react'
import { open as pickDirectory } from '@tauri-apps/plugin-dialog'
import { Shuffle } from 'lucide-react'
import { IconFolder, IconLogo } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { Card } from '../../components/ui/card'
import { randomNickname } from '../../lib/randomNickname'
import { cn } from '../../lib/utils'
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

  const langBtn = cn(
    'h-6 rounded-md bg-transparent! px-2! text-[11px] font-medium text-muted-foreground! transition-[background,color] duration-150 ease-spring hover:text-foreground!',
  )

  return (
    <div className="relative flex h-full min-h-0 w-full flex-1 items-center justify-center overflow-hidden bg-background p-6">
      <Card className="relative z-[1] w-[380px] max-w-full rounded-[18px] bg-card px-7 pb-6 pt-8 text-center shadow-overlay animate-[spring-in_200ms_var(--spring)_both]">
        <div
          className="absolute top-3.5 right-4 inline-flex rounded-lg border border-border bg-muted p-0.5"
          role="group"
          aria-label={t('settings.language')}
        >
          <button
            type="button"
            className={cn(
              langBtn,
              lang === 'zh-CN' && 'bg-card! text-foreground! shadow-[0_1px_2px_rgba(0,0,0,0.08)]',
            )}
            aria-pressed={lang === 'zh-CN'}
            onClick={() => setLang('zh-CN')}
          >
            {t('ui.simplifiedChinese')}
          </button>
          <button
            type="button"
            className={cn(
              langBtn,
              lang === 'en-US' && 'bg-card! text-foreground! shadow-[0_1px_2px_rgba(0,0,0,0.08)]',
            )}
            aria-pressed={lang === 'en-US'}
            onClick={() => setLang('en-US')}
          >
            English
          </button>
        </div>
        <div className="mb-4 flex justify-center">
          <IconLogo size={60} />
        </div>
        <h1 className="m-0 text-xl font-bold tracking-[-0.02em]">{t('app.name')}</h1>
        <p className="mx-0 mt-2 mb-[22px] text-xs text-muted-foreground">
          {configReady ? t('nickname.subtitle') : t('nickname.readingConfig')}
        </p>

        <form
          className="w-full text-left"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <label
            className="mb-2 mt-4 block text-left text-xs font-semibold text-muted-foreground first:mt-0"
            htmlFor="nickname"
          >
            {t('nickname.label')}
          </label>
          <div className="relative">
            <Input
              id="nickname"
              autoFocus
              maxLength={16}
              value={nickname}
              placeholder={t('nickname.placeholder')}
              onChange={(event) => {
                edited.current = true
                setNickname(event.target.value)
              }}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground! transition-[color,background-color] duration-150 ease-spring hover:bg-card! hover:text-primary!"
                  aria-label={t('nickname.reroll')}
                  onClick={rerollNickname}
                >
                  <Shuffle size={15} />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('nickname.reroll')}</TooltipContent>
            </Tooltip>
          </div>

          <label
            className="mb-2 mt-4 block text-left text-xs font-semibold text-muted-foreground"
            htmlFor="download-dir"
          >
            {t('nickname.directory')}
          </label>
          <div className="flex gap-2">
            <Input
              id="download-dir"
              value={downloadDir}
              placeholder={t('nickname.directoryPlaceholder')}
              onChange={(event) => setDownloadDir(event.target.value)}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="icon" onClick={() => void chooseFolder()}>
                  <IconFolder size={17} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('nickname.chooseFolder')}</TooltipContent>
            </Tooltip>
          </div>
          <Button
            className="mt-[14px] h-[38px] w-full rounded-[9px] bg-primary! text-[13px] font-medium text-primary-foreground! transition-[filter,opacity] duration-150 ease-spring hover:brightness-[1.06] disabled:cursor-not-allowed disabled:opacity-[0.45]"
            type="submit"
            disabled={!nickname.trim() || !downloadDir.trim() || busy}
          >
            {busy ? t('nickname.starting') : t('nickname.enter')}
          </Button>
        </form>
      </Card>
    </div>
  )
}
