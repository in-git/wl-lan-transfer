import LanDevicesAnimation from '../../components/animations/LanDevicesAnimation'
import { useLang, useT } from '../../i18n'

export default function EmptyStateView() {
  const t = useT()
  const [lang, setLang] = useLang()
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center bg-background p-10 text-center">
      <div className="nickname-lang empty-lang" role="group" aria-label={t('settings.language')}>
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
      <LanDevicesAnimation />
      <h2 className="mx-0 mt-0.5 mb-1.5 text-lg font-semibold tracking-[-0.02em]">{t('app.name')}</h2>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <span className="rounded-full bg-muted px-2.5 py-[3px] text-[11px] text-muted-foreground">
          {t('empty.tip.discovery')}
        </span>
        <span className="rounded-full bg-muted px-2.5 py-[3px] text-[11px] text-muted-foreground">
          {t('empty.tip.anyFile')}
        </span>
        <span className="rounded-full bg-muted px-2.5 py-[3px] text-[11px] text-muted-foreground">
          {t('empty.tip.noLogin')}
        </span>
      </div>
    </div>
  )
}
