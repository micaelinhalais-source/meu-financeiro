import type { IconName } from '../components/icons/Icon'

export const appRoutes = [
  { id: 'dashboard', label: 'Visão geral', href: '#/dashboard', icon: 'grid' },
  { id: 'transactions', label: 'Lançamentos', href: '#/transactions', icon: 'arrows' },
  { id: 'calendar', label: 'Calendário', href: '#/calendar', icon: 'calendar' },
  { id: 'reports', label: 'Relatórios', href: '#/reports', icon: 'chart' },
  { id: 'accounts', label: 'Contas e cartões', href: '#/accounts', icon: 'wallet' },
  { id: 'cards', label: 'Cartões e faturas', href: '#/cards', icon: 'card' },
  { id: 'third-parties', label: 'Contas de terceiros', href: '#/third-parties', icon: 'users' },
  { id: 'settings', label: 'Configurações', href: '#/settings', icon: 'settings' },
] as const satisfies readonly { id: string; label: string; href: string; icon: IconName }[]

export type AppRoute = (typeof appRoutes)[number]

export function getRouteFromHash(hash: string): AppRoute {
  return appRoutes.find((route) => route.href === hash) ?? appRoutes[0]
}
