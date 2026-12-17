import type { AppRoute } from '../../app/routes'
import { Icon } from '../../components/icons/Icon'

export function DevelopmentPage({ route }: { route: AppRoute }) {
  return (
    <div className="development-page">
      <span className="development-icon"><Icon name={route.icon} /></span>
      <p className="development-eyebrow">MEU FINANCEIRO</p>
      <h1>{route.label}</h1>
      <p className="development-status">Em desenvolvimento</p>
      <p className="development-description">
        Esta seção ainda não está disponível. A navegação está pronta, mas nenhum dado ou operação financeira é executado aqui.
      </p>
      <a className="primary-button development-back" href="#/dashboard">
        <Icon name="grid" />Voltar à visão geral
      </a>
    </div>
  )
}
