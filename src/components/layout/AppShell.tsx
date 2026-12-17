import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { Icon } from '../icons/Icon'
import { appRoutes, type AppRoute } from '../../app/routes'
import './layout.css'

export function AppShell({
  children,
  route,
}: {
  children: ReactNode
  route: AppRoute
}) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchToggleRef = useRef<HTMLButtonElement>(null)

  const searchResults = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase('pt-BR')
    return query
      ? appRoutes.filter((item) => item.label.toLocaleLowerCase('pt-BR').includes(query))
      : []
  }, [searchQuery])

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])

  useEffect(() => {
    const handleShortcut = (event: WindowEventMap['keydown']) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen(true)
        searchInputRef.current?.focus()
      }
    }

    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setSearchQuery('')
      setSearchOpen(false)
      if (window.matchMedia('(max-width: 700px)').matches) {
        searchToggleRef.current?.focus()
      } else {
        event.currentTarget.blur()
      }
    }

    if (event.key === 'Enter' && searchResults.length === 1) {
      window.location.hash = searchResults[0].href
      setSearchQuery('')
      setSearchOpen(false)
    }
  }

  const dismissSearch = () => {
    setSearchQuery('')
    setSearchOpen(false)
  }

  const openNotifications = () => {
    setNotificationsOpen((open) => !open)
  }

  const navigationLinks = appRoutes.filter((item) => item.id !== 'settings')
  const settingsRoute = appRoutes.find((item) => item.id === 'settings')!

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#/dashboard" aria-label="Meu Financeiro, visão geral">
          <span className="brand-mark" aria-hidden="true"><span /><span /><span /></span>
          <span>meu<span className="brand-light">financeiro</span></span>
        </a>
        <div className="sidebar-caption">MENU PRINCIPAL</div>
        <nav className="sidebar-nav" aria-label="Navegação principal">
          {navigationLinks.map((item) => (
            <a
              className={`nav-link${route.id === item.id ? ' active' : ''}`}
              href={item.href}
              key={item.id}
              aria-current={route.id === item.id ? 'page' : undefined}
            >
              <Icon name={item.icon} /><span>{item.label}</span>
            </a>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <a
            className={`nav-link${route.id === settingsRoute.id ? ' active' : ''}`}
            href={settingsRoute.href}
            aria-current={route.id === settingsRoute.id ? 'page' : undefined}
          >
            <Icon name="settings" /><span>Configurações</span>
          </a>
          <div className="sidebar-note"><span className="note-icon" aria-hidden="true">✦</span><p>Uma vida financeira mais leve começa com clareza.</p><span className="note-spark" aria-hidden="true">✳</span></div>
          <div className="profile-row"><div className="avatar" aria-hidden="true">MF</div><div className="profile-text"><strong>Minha conta</strong><span>Modo demonstração</span></div><Icon name="dots" className="profile-dots" /></div>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="breadcrumb"><span>Meu espaço</span><Icon name="chevron" /><strong>{route.label}</strong></div>
          <div className="topbar-actions">
            <div className={`search-box${searchOpen ? ' search-open' : ''}`}>
              <Icon name="search" />
              <input
                ref={searchInputRef}
                id="global-search-input"
                aria-label="Buscar seções do Meu Financeiro"
        aria-controls={searchQuery.trim() ? 'search-results' : undefined}
        aria-describedby={searchQuery.trim() ? 'search-hint' : undefined}
                placeholder="Buscar seções"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={handleSearchKeyDown}
              />
              <kbd>⌘ / Ctrl K</kbd>
              {searchQuery.trim() && (
                <div className="search-results" id="search-results" role="region" aria-live="polite" aria-label="Resultados da busca por seções">
                  <p id="search-hint">Busca limitada às seções do aplicativo. Não pesquisa dados financeiros.</p>
                  {searchResults.length ? searchResults.map((item) => (
                    <a href={item.href} key={item.id} onClick={dismissSearch}>
                      <Icon name={item.icon} /><span>{item.label}</span><Icon name="chevron" />
                    </a>
                  )) : <span className="search-empty" role="status">Nenhuma seção encontrada.</span>}
                </div>
              )}
            </div>
            <button
              ref={searchToggleRef}
              className="search-toggle"
              type="button"
              aria-label={searchOpen ? 'Fechar busca' : 'Abrir busca'}
              aria-expanded={searchOpen}
              aria-controls="global-search-input"
              onClick={() => setSearchOpen((open) => !open)}
            >
              <Icon name={searchOpen ? 'close' : 'search'} />
            </button>
            <div className="notification-area">
              <button
                className="icon-button notification-button"
                type="button"
                aria-label="Notificações"
                aria-expanded={notificationsOpen}
                aria-controls={notificationsOpen ? 'notifications-panel' : undefined}
                onClick={openNotifications}
              >
                <Icon name="bell" />
              </button>
              {notificationsOpen && (
                <div className="notifications-popover" id="notifications-panel" role="status" aria-live="polite">
                  <strong>Nenhuma notificação</strong>
                  <p>Notificações reais ainda não estão disponíveis nesta demonstração.</p>
                </div>
              )}
            </div>
            <div className="top-avatar" role="img" aria-label="Perfil da conta de demonstração">MF</div>
          </div>
        </header>
        <main>{children}</main>
      </div>
    </div>
  )
}
