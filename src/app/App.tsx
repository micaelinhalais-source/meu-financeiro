import { useEffect, useState } from 'react'
import { AppShell } from '../components/layout/AppShell'
import { FeedbackToast, type FeedbackMessage } from '../components/feedback/FeedbackToast'
import { DashboardPage } from '../features/dashboard/DashboardPage'
import { DevelopmentPage } from '../features/development/DevelopmentPage'
import { TransactionsPage } from '../features/transactions/TransactionsPage'
import { CardsPage } from '../features/cards/CardsPage'
import { getRouteFromHash, type AppRoute } from './routes'

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => getRouteFromHash(window.location.hash))
  const [feedback, setFeedback] = useState<FeedbackMessage | null>(null)

  useEffect(() => {
    const syncRoute = () => setRoute(getRouteFromHash(window.location.hash))

    if (!window.location.hash) {
      window.history.replaceState(null, '', '#/dashboard')
    }

    syncRoute()
    window.addEventListener('hashchange', syncRoute)
    return () => window.removeEventListener('hashchange', syncRoute)
  }, [])

  const content = route.id === 'dashboard'
    ? <DashboardPage onFeedback={setFeedback} />
    : route.id === 'transactions'
      ? <TransactionsPage onFeedback={setFeedback} />
      : route.id === 'cards'
        ? <CardsPage onFeedback={setFeedback} />
      : <DevelopmentPage route={route} />

  return (
    <>
      <AppShell route={route}>
        {content}
      </AppShell>
      <FeedbackToast feedback={feedback} onDismiss={() => setFeedback(null)} />
    </>
  )
}
