import { IconRadar } from '../../components/Icons'
import { useT } from '../../i18n'

export default function EmptyStateView() {
  const t = useT()
  return (
    <div className="empty-state">
      <div className="radar-visual">
        <span className="radar-ring ring-1" />
        <span className="radar-ring ring-2" />
        <span className="radar-ring ring-3" />
        <span className="radar-core">
          <IconRadar size={44} />
        </span>
      </div>
      <h2>{t('app.name')}</h2>
      <div className="empty-tips">
        <span>{t('empty.tip.discovery')}</span>
        <span>{t('empty.tip.anyFile')}</span>
        <span>{t('empty.tip.noLogin')}</span>
      </div>
    </div>
  )
}
