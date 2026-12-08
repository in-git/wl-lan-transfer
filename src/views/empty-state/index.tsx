import LanDevicesAnimation from '../../components/animations/LanDevicesAnimation'
import { useLang, useT } from '../../i18n'

export default function EmptyStateView() {
  const t = useT()
  const [lang, setLang] = useLang()
  return (
    <div className="empty-state">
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
      <h2>{t('app.name')}</h2>
      <div className="empty-tips">
        <span>{t('empty.tip.discovery')}</span>
        <span>{t('empty.tip.anyFile')}</span>
        <span>{t('empty.tip.noLogin')}</span>
      </div>
    </div>
  )
}
