import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../components/icons/Icon'
import type { FeedbackMessage } from '../../components/feedback/FeedbackToast'
import { addMonths, buildCardStatements, cents, createInstallmentSchedule, distributeResponsibility, sumCents, validateCreditCard, validateResponsibilityAllocations, type CardInstallment, type CardPurchase, type CardStatement, type CardStatementPayment, type CreditCard, type FinancialStatus, type LedgerEntry, type Receivable, type ReceivableCollectionEntry, type ResponsibilityAllocation, type YearMonth } from '../transactions/domain/index.ts'
import { parseBrlToCents } from '../transactions/application/moneyInput.ts'
import { LocalStorageTransactionRepository } from '../transactions/application/TransactionRepository.ts'
import type { FinancialRepository } from '../transactions/application/FinancialRepository.ts'
import type { TransactionRecord } from '../transactions/application/transactionRecords.ts'
import { transactionCategories } from '../transactions/data/transactionCatalog'
import { buildCardStatementViews, buildFutureCommitments, buildReceivableViews, summarizeCardMonth } from './application/cardViews.ts'
import './cards.css'

interface LoadedData {
  cards: CreditCard[]
  purchases: CardPurchase[]
  statements: CardStatement[]
  payments: CardStatementPayment[]
  receivables: Receivable[]
  collections: ReceivableCollectionEntry[]
  transactions: TransactionRecord[]
  ledger: LedgerEntry[]
}

type RepositoryState = { repository: FinancialRepository | null; error: string }
type ResponsibilityMode = 'self' | 'shared' | 'third_party'
type PersonDraft = { name: string; amount: string; personId?: string }

const todayString = (date = new Date()) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
const currentMonth = (date = new Date()) => ({ year: date.getFullYear(), month: date.getMonth() + 1 })
const monthValue = ({ year, month }: YearMonth) => `${year}-${String(month).padStart(2, '0')}`
const monthFromValue = (value: string): YearMonth => ({ year: Number(value.slice(0, 4)), month: Number(value.slice(5, 7)) })
const formatCurrency = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value / 100)
const formatMonth = (month: YearMonth) => new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(month.year, month.month - 1, 1)))
const formatDate = (date: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${date}T12:00:00`))
const purchaseStatusLabels: Record<CardPurchase['status'], string> = { forecast: 'Prevista', confirmed: 'Confirmada', cancelled: 'Cancelada' }
const statementStatusLabels: Record<string, string> = {
  forecast: 'Prevista', open: 'Aberta', closed: 'Fechada', partially_paid: 'Parcialmente paga', paid: 'Paga', cancelled: 'Cancelada',
}

function emptyData(): LoadedData {
  return { cards: [], purchases: [], statements: [], payments: [], receivables: [], collections: [], transactions: [], ledger: [] }
}

function personIdForName(name: string) {
  const slug = name.trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (!slug) throw new TypeError('Informe o nome da pessoa.')
  return `local-person:${slug}`
}

export function CardsPage({ onFeedback }: { onFeedback: (feedback: FeedbackMessage) => void }) {
  const [repositoryState] = useState<RepositoryState>(() => {
    try {
      return { repository: new LocalStorageTransactionRepository(window.localStorage), error: '' }
    } catch (error) {
      return { repository: null, error: error instanceof Error ? error.message : 'O armazenamento local não está disponível.' }
    }
  })
  const repositoryRef = useRef(repositoryState.repository)
  const [data, setData] = useState<LoadedData>(emptyData)
  const [loading, setLoading] = useState(Boolean(repositoryState.repository))
  const [storageError, setStorageError] = useState(repositoryState.error)
  const [month, setMonth] = useState<YearMonth>(currentMonth)
  const [cardFormOpen, setCardFormOpen] = useState(false)
  const [editingCardId, setEditingCardId] = useState<string | null>(null)
  const [cardName, setCardName] = useState('')
  const [closingDay, setClosingDay] = useState('10')
  const [dueDay, setDueDay] = useState('20')
  const [creditLimit, setCreditLimit] = useState('')
  const [availableLimit, setAvailableLimit] = useState('')
  const [purchaseFormOpen, setPurchaseFormOpen] = useState(false)
  const [editingPurchaseId, setEditingPurchaseId] = useState<string | null>(null)
  const [description, setDescription] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [amount, setAmount] = useState('')
  const [purchasedOn, setPurchasedOn] = useState(todayString)
  const [purchaseCardId, setPurchaseCardId] = useState('')
  const [installmentCount, setInstallmentCount] = useState('1')
  const [purchaseStatus, setPurchaseStatus] = useState<CardPurchase['status']>('confirmed')
  const [responsibilityMode, setResponsibilityMode] = useState<ResponsibilityMode>('self')
  const [ownAmount, setOwnAmount] = useState('')
  const [people, setPeople] = useState<PersonDraft[]>([{ name: '', amount: '' }])
  const [purchaseError, setPurchaseError] = useState('')
  const [saving, setSaving] = useState(false)
  const [payingStatementId, setPayingStatementId] = useState<string | null>(null)
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentAccount, setPaymentAccount] = useState('')
  const [paymentStatus, setPaymentStatus] = useState<FinancialStatus>('paid')
  const [receivingId, setReceivingId] = useState<string | null>(null)
  const [receivedAmount, setReceivedAmount] = useState('')
  const [receivingAccount, setReceivingAccount] = useState('')

  const refresh = useCallback(async () => {
    const repository = repositoryRef.current
    if (!repository) return
    const [cards, purchases, statements, payments, receivables, collections, transactions, ledger] = await Promise.all([
      repository.listCreditCards(), repository.listCardPurchases(), repository.listCardStatements(),
      repository.listCardPayments(), repository.listReceivables(), repository.listReceivableCollections(),
      repository.list(), repository.listLedgerEntries(),
    ])
    setData({ cards, purchases, statements, payments, receivables, collections, transactions, ledger })
    setPurchaseCardId((current) => current || cards[0]?.id || '')
    setStorageError('')
  }, [])

  useEffect(() => {
    if (!repositoryRef.current) return
    void refresh().catch((error: unknown) => setStorageError(error instanceof Error ? error.message : 'Não foi possível carregar os dados locais.'))
      .finally(() => setLoading(false))
  }, [refresh])

  const installments = useMemo(() => data.transactions.flatMap((record) =>
    record.origin === 'card' && record.entry.kind === 'expense' ? [record.entry as CardInstallment] : [],
  ), [data.transactions])
  const expenses = useMemo(() => data.ledger.filter((entry): entry is Extract<LedgerEntry, { kind: 'expense' }> =>
    entry.kind === 'expense' && entry.source?.kind !== 'card_installment',
  ), [data.ledger])
  const asOfDate = todayString()
  const currentStatements = useMemo(() => data.cards.flatMap((card) => buildCardStatements(
    card, installments.filter((item) => item.cardId === card.id), asOfDate,
    data.statements.filter((statement) => statement.cardId === card.id),
  )), [data.cards, data.statements, installments, asOfDate])
  const selectedStatements = useMemo(() => currentStatements.filter((statement) =>
    statement.billingMonth.year === month.year && statement.billingMonth.month === month.month,
  ), [currentStatements, month])
  const invoiceViews = useMemo(() => buildCardStatementViews(data.cards, selectedStatements, installments, data.payments, expenses)
    .sort((left, right) => left.cardName.localeCompare(right.cardName, 'pt-BR')), [data.cards, selectedStatements, installments, data.payments, expenses])
  const overview = useMemo(() => summarizeCardMonth(month, currentStatements, installments, data.payments, expenses),
    [month, currentStatements, installments, data.payments, expenses])
  const futureStart = addMonths(month, 1)
  const futureCommitments = useMemo(() => buildFutureCommitments(futureStart, 6, currentStatements, installments, data.payments, expenses),
    [futureStart, currentStatements, installments, data.payments, expenses])
  const receivableViews = useMemo(() => buildReceivableViews(data.receivables, data.purchases, expenses, data.collections),
    [data.receivables, data.purchases, expenses, data.collections])

  const cardPurchasesForStatement = () => new Map(data.purchases.map((purchase) => [purchase.id, purchase]))
  const moveMonth = (delta: number) => setMonth((value) => addMonths(value, delta))
  const resetCardForm = () => {
    setEditingCardId(null); setCardName(''); setClosingDay('10'); setDueDay('20'); setCreditLimit(''); setAvailableLimit('')
  }
  const openCardEditor = (card: CreditCard) => {
    setEditingCardId(card.id); setCardName(card.name); setClosingDay(String(card.closingDay)); setDueDay(String(card.dueDay))
    setCreditLimit(card.creditLimitCents === undefined ? '' : (card.creditLimitCents / 100).toFixed(2).replace('.', ','))
    setAvailableLimit(card.availableLimitCents === undefined ? '' : (card.availableLimitCents / 100).toFixed(2).replace('.', ','))
    setCardFormOpen(true)
  }

  const saveCard = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const repository = repositoryRef.current
    if (!repository) return
    setSaving(true)
    try {
      const prior = data.cards.find((card) => card.id === editingCardId)
      const card: CreditCard = {
        id: prior?.id ?? window.crypto.randomUUID(), userId: prior?.userId ?? 'local-user',
        kind: 'credit_card', name: cardName.trim(), closingDay: Number(closingDay), dueDay: Number(dueDay),
        ...(creditLimit.trim() ? { creditLimitCents: parseBrlToCents(creditLimit) } : {}),
        ...(availableLimit.trim() ? { availableLimitCents: parseBrlToCents(availableLimit, { allowZero: true }) } : {}),
        currency: 'BRL',
      }
      validateCreditCard(card)
      if (prior) await repository.updateCreditCard(card)
      else await repository.createCreditCard(card)
      await refresh()
      setCardFormOpen(false); resetCardForm()
      onFeedback({ title: prior ? 'Cartão atualizado' : 'Cartão cadastrado', message: 'Os dados foram salvos localmente neste navegador.' })
    } catch (error) {
      onFeedback({ title: 'Não foi possível salvar o cartão', message: error instanceof Error ? error.message : 'Revise os dados e tente novamente.' })
    } finally { setSaving(false) }
  }

  const buildPurchaseDraft = (): { purchase: CardPurchase; installments: CardInstallment[] } => {
    const card = data.cards.find((item) => item.id === purchaseCardId)
    if (!card) throw new RangeError('Cadastre ou selecione um cartão.')
    const amountCents = parseBrlToCents(amount)
    const participants: { owner: ResponsibilityAllocation['owner']; weight: number }[] = []
    if (responsibilityMode !== 'third_party') {
      const ownCents = responsibilityMode === 'self' ? amountCents : parseBrlToCents(ownAmount)
      if (ownCents > 0) participants.push({ owner: { kind: 'self' }, weight: ownCents })
    }
    const personLabels: Record<string, string> = {}
    if (responsibilityMode !== 'self') {
      for (const person of people) {
        const personId = person.personId ?? personIdForName(person.name)
        const personCents = parseBrlToCents(person.amount)
        if (personLabels[personId]) throw new RangeError('Cada pessoa deve aparecer apenas uma vez no rateio.')
        personLabels[personId] = person.name.trim()
        participants.push({ owner: { kind: 'third_party', personId }, weight: personCents })
      }
    }
    if (sumCents(participants.map((participant) => cents(participant.weight))) !== amountCents) {
      throw new RangeError('Os valores de responsabilidade devem fechar exatamente com o valor total da compra.')
    }
    const allocations = distributeResponsibility(amountCents, participants)
    validateResponsibilityAllocations(amountCents, allocations)
    const purchase: CardPurchase = {
      id: 'preview-card-purchase', userId: card.userId, cardId: card.id, currency: 'BRL',
      description: description.trim(), categoryId, purchasedOn, amountCents,
      installmentCount: Number(installmentCount), allocations, personLabels, status: purchaseStatus,
    }
    const schedule = createInstallmentSchedule(purchase, card)
    return { purchase, installments: schedule }
  }

  let preview: ReturnType<typeof buildPurchaseDraft> | null = null
  let previewValidationError = ''
  if (purchaseFormOpen && description.trim() && categoryId && amount && purchasedOn && purchaseCardId) {
    try { preview = buildPurchaseDraft() }
    catch (error) { preview = null; previewValidationError = error instanceof Error ? error.message : 'Revise os dados do rateio.' }
  }

  const resetPurchaseForm = () => {
    setEditingPurchaseId(null)
    setDescription(''); setCategoryId(''); setAmount(''); setPurchasedOn(todayString()); setInstallmentCount('1')
    setPurchaseStatus('confirmed'); setResponsibilityMode('self'); setOwnAmount(''); setPeople([{ name: '', amount: '' }]); setPurchaseError('')
  }
  const editPurchase = (purchase: CardPurchase) => {
    setEditingPurchaseId(purchase.id)
    setDescription(purchase.description)
    setCategoryId(purchase.categoryId)
    setAmount((purchase.amountCents / 100).toFixed(2).replace('.', ','))
    setPurchasedOn(purchase.purchasedOn)
    setPurchaseCardId(purchase.cardId)
    setInstallmentCount(String(purchase.installmentCount))
    setPurchaseStatus(purchase.status)
    const own = purchase.allocations.find((allocation) => allocation.owner.kind === 'self')
    const thirdParties = purchase.allocations.flatMap((allocation) => allocation.owner.kind === 'third_party'
      ? [{ name: purchase.personLabels?.[allocation.owner.personId] ?? allocation.owner.personId,
        personId: allocation.owner.personId, amount: (allocation.amountCents / 100).toFixed(2).replace('.', ',') }]
      : [])
    setResponsibilityMode(own ? thirdParties.length ? 'shared' : 'self' : 'third_party')
    setOwnAmount(own ? (own.amountCents / 100).toFixed(2).replace('.', ',') : '')
    setPeople(thirdParties.length ? thirdParties : [{ name: '', amount: '' }])
    setPurchaseError('')
    setPurchaseFormOpen(true)
  }
  const startNewPurchase = () => {
    if (purchaseFormOpen && !editingPurchaseId) {
      setPurchaseFormOpen(false)
      resetPurchaseForm()
      return
    }
    resetPurchaseForm()
    setPurchaseFormOpen(true)
  }
  const savePurchase = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const repository = repositoryRef.current
    if (!repository) return
    setSaving(true); setPurchaseError('')
    try {
      const { purchase, installments: schedule } = buildPurchaseDraft()
      if (editingPurchaseId) {
        await repository.updateCardPurchase({ ...purchase, id: editingPurchaseId }, { asOf: todayString() })
      } else {
        const savedPurchase = { ...purchase, id: window.crypto.randomUUID() }
        await repository.registerCardPurchase(savedPurchase, {
          asOf: todayString(), recordedAt: new Date().toISOString(),
        })
      }
      await refresh()
      setPurchaseFormOpen(false); resetPurchaseForm()
      onFeedback({
        title: editingPurchaseId ? 'Compra atualizada' : 'Compra cadastrada',
        message: editingPurchaseId ? 'Os dados permitidos foram atualizados; o valor e o rateio original foram preservados.' :
          `${schedule.length} parcela(s) foram adicionadas ao razão compartilhado e às respectivas faturas.`,
      })
    } catch (error) {
      setPurchaseError(error instanceof Error ? error.message : 'Revise os dados da compra.')
    } finally { setSaving(false) }
  }

  const recordPayment = async (event: FormEvent<HTMLFormElement>, statement: CardStatement) => {
    event.preventDefault()
    const repository = repositoryRef.current
    if (!repository) return
    setSaving(true)
    try {
      const card = data.cards.find((item) => item.id === statement.cardId)!
      const payment: CardStatementPayment = {
        id: window.crypto.randomUUID(), userId: card.userId, kind: 'transfer', purpose: 'card_statement_payment',
        description: `Pagamento da fatura ${card.name} — ${formatMonth(statement.billingMonth)}`,
        amountCents: parseBrlToCents(paymentAmount), currency: 'BRL', status: paymentStatus,
        occurredOn: todayString(), fromAccountId: paymentAccount.trim(), cardId: card.id, statementId: statement.id,
      }
      await repository.recordCardStatementPayment(payment)
      await refresh()
      setPayingStatementId(null); setPaymentAmount(''); setPaymentAccount('')
      onFeedback({ title: 'Pagamento registrado', message: 'O pagamento ficou registrado como transferência, sem criar uma nova despesa.' })
    } catch (error) {
      onFeedback({ title: 'Não foi possível registrar o pagamento', message: error instanceof Error ? error.message : 'Revise os dados e tente novamente.' })
    } finally { setSaving(false) }
  }

  const markPaymentPaid = async (payment: CardStatementPayment) => {
    const repository = repositoryRef.current
    if (!repository) return
    try {
      await repository.updateCardStatementPayment({ ...payment, status: 'paid' })
      await refresh()
      onFeedback({ title: 'Pagamento atualizado', message: 'O saldo da fatura foi atualizado usando o valor já registrado.' })
    } catch (error) {
      onFeedback({ title: 'Não foi possível atualizar', message: error instanceof Error ? error.message : 'Tente novamente.' })
    }
  }
  const cancelPayment = async (payment: CardStatementPayment) => {
    const repository = repositoryRef.current
    if (!repository) return
    try {
      await repository.updateCardStatementPayment({ ...payment, status: 'cancelled' })
      await refresh()
      onFeedback({ title: 'Pagamento cancelado', message: 'O movimento foi mantido no histórico e deixou de comprometer a fatura.' })
    } catch (error) {
      onFeedback({ title: 'Não foi possível cancelar', message: error instanceof Error ? error.message : 'Tente novamente.' })
    }
  }

  const recordCollection = async (event: FormEvent<HTMLFormElement>, receivable: Receivable) => {
    event.preventDefault()
    const repository = repositoryRef.current
    if (!repository) return
    setSaving(true)
    try {
      const entry: ReceivableCollectionEntry = {
        id: window.crypto.randomUUID(), userId: receivable.userId, kind: 'receivable_collection',
        description: `Reembolso recebido — ${receivable.personId}`, amountCents: parseBrlToCents(receivedAmount),
        currency: 'BRL', status: 'paid', occurredOn: todayString(), receivableId: receivable.id,
        accountId: receivingAccount.trim(),
      }
      await repository.recordReceivableCollection(entry)
      await refresh()
      setReceivingId(null); setReceivedAmount(''); setReceivingAccount('')
      onFeedback({ title: 'Recebimento registrado', message: 'O valor foi registrado como recebimento de terceiro, não como receita.' })
    } catch (error) {
      onFeedback({ title: 'Não foi possível registrar o recebimento', message: error instanceof Error ? error.message : 'Revise os dados e tente novamente.' })
    } finally { setSaving(false) }
  }

  const cancelPurchase = async (purchase: CardPurchase) => {
    if (!window.confirm(`Cancelar a compra “${purchase.description}” e suas parcelas futuras?`)) return
    try {
      await repositoryRef.current?.cancelCardPurchase(purchase.id, todayString())
      await refresh()
      onFeedback({ title: 'Compra cancelada', message: 'As parcelas foram canceladas e o histórico de recebimentos foi preservado.' })
    } catch (error) {
      onFeedback({ title: 'Não foi possível cancelar', message: error instanceof Error ? error.message : 'Tente novamente.' })
    }
  }

  const formatMonthChange = (delta: number) => moveMonth(delta)
  const paymentStatusLabel: Record<FinancialStatus, string> = { forecast: 'Previsto', confirmed: 'Confirmado', paid: 'Pago', cancelled: 'Cancelado' }

  return (
    <div className="cards-page">
      <header className="cards-heading">
        <div><p className="cards-eyebrow">COMPROMISSOS DOS CARTÕES</p><h1>Cartões e faturas</h1><p>Compras, parcelas, pagamentos e valores de terceiros em uma visão organizada.</p></div>
        <div className="cards-heading-actions">
          <button className="secondary-button" type="button" onClick={() => { setCardFormOpen((open) => !open); if (cardFormOpen) resetCardForm() }} aria-expanded={cardFormOpen}>
            <Icon name="wallet" />{cardFormOpen ? 'Fechar cadastro' : 'Cadastrar cartão'}
          </button>
          <button className="primary-button" type="button" onClick={startNewPurchase} aria-expanded={purchaseFormOpen} disabled={!data.cards.length}>
            <Icon name="plus" />{purchaseFormOpen ? 'Fechar compra' : 'Nova compra'}
          </button>
        </div>
      </header>

      <div className="cards-local-note" role="note"><span className="demo-dot" aria-hidden="true" /><div><strong>Dados cadastrados localmente</strong><span>Cartões e compras ficam neste navegador durante a prototipação. Valores de demonstração não são misturados a estes registros.</span></div></div>
      {storageError && <div className="cards-error" role="alert">{storageError}</div>}

      {cardFormOpen && <section className="cards-panel" aria-labelledby="card-form-title">
        <div className="cards-section-title"><div><span className="cards-eyebrow">DADOS CADASTRAIS</span><h2 id="card-form-title">{editingCardId ? 'Editar cartão' : 'Novo cartão'}</h2></div></div>
        <form className="cards-form-grid" onSubmit={(event) => void saveCard(event)}>
          <label className="field-wide">Nome do cartão<input required maxLength={60} value={cardName} onChange={(event) => setCardName(event.target.value)} placeholder="Ex.: Cartão principal" /></label>
          <label>Dia de fechamento<input required type="number" min="1" max="31" value={closingDay} onChange={(event) => setClosingDay(event.target.value)} /></label>
          <label>Dia de vencimento<input required type="number" min="1" max="31" value={dueDay} onChange={(event) => setDueDay(event.target.value)} /></label>
          <label>Limite total (opcional)<input inputMode="decimal" value={creditLimit} onChange={(event) => setCreditLimit(event.target.value)} placeholder="0,00" /></label>
          <label>Limite disponível informado (opcional)<input inputMode="decimal" value={availableLimit} onChange={(event) => setAvailableLimit(event.target.value)} placeholder="Informe como consta no emissor" /><small>Valor manual, sem cálculo estimado.</small></label>
          <div className="cards-form-actions field-wide"><button className="secondary-button" type="button" onClick={() => { setCardFormOpen(false); resetCardForm() }}>Cancelar</button><button className="primary-button" disabled={saving}>{saving ? 'Salvando…' : 'Salvar cartão'}</button></div>
        </form>
      </section>}

      {purchaseFormOpen && <section className="cards-panel" aria-labelledby="purchase-form-title">
        <div className="cards-section-title"><div><span className="cards-eyebrow">REGISTRO DA COMPRA</span><h2 id="purchase-form-title">{editingPurchaseId ? 'Editar compra' : 'Nova compra no cartão'}</h2><p>A compra será registrada uma vez; as parcelas alimentarão Lançamentos.</p></div></div>
        <form onChange={() => { if (purchaseError) setPurchaseError('') }} onSubmit={(event) => void savePurchase(event)}>
          <div className="cards-form-grid">
            <label className="field-wide">Descrição<input required maxLength={100} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Ex.: compra compartilhada" /></label>
            <label>Categoria<select required value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">Selecione</option>{transactionCategories.expense.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}</select></label>
            <label>Valor total (R$)<input required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0,00" /></label>
            <label>Data da compra<input required type="date" value={purchasedOn} onChange={(event) => setPurchasedOn(event.target.value)} /></label>
            <label>Cartão<select required value={purchaseCardId} onChange={(event) => setPurchaseCardId(event.target.value)}><option value="">Selecione</option>{data.cards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select></label>
            <label>Compra<select value={installmentCount === '1' ? 'single' : 'installments'} onChange={(event) => setInstallmentCount(event.target.value === 'single' ? '1' : '2')}><option value="single">À vista (1 parcela)</option><option value="installments">Parcelada</option></select></label>
            {installmentCount !== '1' && <label>Quantidade de parcelas<input required type="number" min="2" max="60" value={installmentCount} onChange={(event) => setInstallmentCount(event.target.value)} /></label>}
            <label>Status da compra<select value={purchaseStatus} onChange={(event) => setPurchaseStatus(event.target.value as CardPurchase['status'])}><option value="forecast">Prevista</option><option value="confirmed">Confirmada</option></select></label>
            <fieldset className="cards-responsibility field-wide"><legend>Responsabilidade econômica</legend>
              <div className="responsibility-options">
                <label><input type="radio" name="card-responsibility" checked={responsibilityMode === 'self'} onChange={() => setResponsibilityMode('self')} />Própria</label>
                <label><input type="radio" name="card-responsibility" checked={responsibilityMode === 'shared'} onChange={() => setResponsibilityMode('shared')} />Compartilhada</label>
                <label><input type="radio" name="card-responsibility" checked={responsibilityMode === 'third_party'} onChange={() => setResponsibilityMode('third_party')} />De terceiros</label>
              </div>
              {responsibilityMode === 'shared' && <label>Sua responsabilidade (R$)<input required inputMode="decimal" value={ownAmount} onChange={(event) => setOwnAmount(event.target.value)} placeholder="0,00" /></label>}
              {responsibilityMode !== 'self' && <div className="card-people-list">
                {people.map((person, index) => <div className="card-person-row" key={index}>
                  <label>Nome da pessoa<input required value={person.name} onChange={(event) => setPeople((items) => items.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} placeholder="Pessoa responsável" /></label>
                  <label>Valor (R$)<input required inputMode="decimal" value={person.amount} onChange={(event) => setPeople((items) => items.map((item, i) => i === index ? { ...item, amount: event.target.value } : item))} placeholder="0,00" /></label>
                  {people.length > 1 && <button type="button" className="remove-person" aria-label={`Remover pessoa ${index + 1}`} onClick={() => setPeople((items) => items.filter((_, i) => i !== index))}><Icon name="close" /></button>}
                </div>)}
                <button className="inline-action" type="button" onClick={() => setPeople((items) => [...items, { name: '', amount: '' }])}><Icon name="plus" />Adicionar pessoa</button>
              </div>}
            </fieldset>
          </div>
          {(purchaseError || previewValidationError) && <p className="cards-error" role="alert">{purchaseError || previewValidationError}</p>}
          <div className="cards-preview" aria-live="polite">
            <div className="cards-section-title"><div><h3>Prévia das parcelas</h3><p>Competências e valores calculados pelo domínio.</p></div></div>
            {!preview ? <p className="cards-muted">Preencha os campos e um rateio que feche exatamente para visualizar as parcelas.</p> : <div className="installment-preview-list">
              {preview.installments.map((installment) => <div className="installment-preview-row" key={installment.id}>
                <span>{installment.sequence}/{installment.count}</span><strong>{formatCurrency(installment.amountCents)}</strong><span>{formatMonth(installment.billingMonth)}</span><span>{installment.dueOn ? `Vence ${formatDate(installment.dueOn)}` : 'Vencimento não informado'}</span>
              </div>)}
              <div className="preview-responsibilities"><strong>Rateio da compra</strong>{preview.purchase.allocations.map((allocation) => <span key={allocation.owner.kind === 'self' ? 'self' : allocation.owner.personId}>{allocation.owner.kind === 'self' ? 'Você' : preview.purchase.personLabels?.[allocation.owner.personId]}: {formatCurrency(allocation.amountCents)}</span>)}</div>
            </div>}
          </div>
          <div className="cards-form-actions"><button className="secondary-button" type="button" onClick={() => { setPurchaseFormOpen(false); resetPurchaseForm() }}>Cancelar</button><button className="primary-button" disabled={saving || !preview}>{saving ? 'Salvando…' : editingPurchaseId ? 'Salvar alterações' : 'Confirmar compra'}</button></div>
        </form>
      </section>}

      <section className="cards-overview" aria-labelledby="cards-overview-title">
        <div className="cards-overview-header">
          <div><span className="cards-eyebrow">COMPETÊNCIA</span><h2 id="cards-overview-title">Compromisso dos cartões</h2></div>
          <div className="cards-month-control"><button type="button" aria-label="Mês anterior" onClick={() => formatMonthChange(-1)}><Icon name="chevron" /></button><strong>{formatMonth(month)}</strong><button type="button" aria-label="Próximo mês" onClick={() => formatMonthChange(1)}><Icon name="chevron" /></button><label className="month-picker">Ir para mês<input id="card-month-input" aria-label="Selecionar competência" type="month" value={monthValue(month)} onChange={(event) => event.target.value && setMonth(monthFromValue(event.target.value))} /></label></div>
        </div>
        <div className="cards-metrics">
          <article><span>Compromisso restante</span><strong>{formatCurrency(overview.commitmentCents)}</strong><small>Saldo de faturas após pagamentos realizados</small></article>
          <article><span>Total das faturas</span><strong>{formatCurrency(overview.issuerTotalCents)}</strong><small>Valor bruto devido à operadora</small></article>
          <article><span>Responsabilidade pessoal</span><strong>{formatCurrency(overview.personalCents)}</strong><small>Parte econômica atribuída a você</small></article>
          <article><span>Valores de terceiros</span><strong>{formatCurrency(overview.thirdPartyCents)}</strong><small>Responsabilidade separada em recebíveis</small></article>
        </div>
      </section>

      <section className="cards-panel" aria-labelledby="cards-list-title">
        <div className="cards-section-title"><div><h2 id="cards-list-title">Faturas por cartão</h2><p>{formatMonth(month)} · composição e pagamentos</p></div></div>
        {loading ? <p className="cards-muted" role="status">Carregando cartões e faturas…</p> : !data.cards.length ? <div className="cards-empty"><span><Icon name="wallet" /></span><strong>Nenhum cartão cadastrado</strong><p>Cadastre um cartão para começar. Nenhum valor fictício é exibido nesta tela.</p><button type="button" className="primary-button" onClick={() => setCardFormOpen(true)}>Cadastrar cartão</button></div> : <div className="cards-card-list">
          {data.cards.map((card) => {
            const views = invoiceViews.filter((view) => view.statement.cardId === card.id)
            return <article className="credit-card-section" key={card.id}>
              <div className="credit-card-header"><div className="credit-card-mark" aria-hidden="true"><Icon name="wallet" /></div><div className="credit-card-heading"><h3>{card.name}</h3><span>Fecha dia {card.closingDay} · vence dia {card.dueDay}</span></div><button type="button" className="secondary-button" onClick={() => openCardEditor(card)}>Editar dados</button></div>
              <div className="card-limit-details"><span>Limite total <strong>{card.creditLimitCents === undefined ? 'Não informado' : formatCurrency(card.creditLimitCents)}</strong></span><span>Disponível informado <strong>{card.availableLimitCents === undefined ? 'Não informado' : formatCurrency(card.availableLimitCents)}</strong><small>Valor manual</small></span></div>
              {!views.length ? <p className="cards-muted">Não há fatura cadastrada para esta competência.</p> : views.map((view) => {
                const purchaseMap = cardPurchasesForStatement()
                const statementPayments = data.payments.filter((payment) => payment.statementId === view.statement.id)
                return <div className="invoice-card" key={view.statement.id}>
                  <div className="invoice-summary-row"><div><span className="cards-eyebrow">FATURA · {formatMonth(view.statement.billingMonth)}</span><strong>Vencimento {formatDate(view.statement.dueOn)}</strong></div><span className={`invoice-status invoice-status-${view.balance.status}`}>{statementStatusLabels[view.balance.status]}</span></div>
                  <div className="invoice-amount-grid"><div><span>Total da operadora</span><strong>{formatCurrency(view.balance.totalCents)}</strong></div><div><span>Total pago</span><strong>{formatCurrency(view.balance.paidCents)}</strong></div><div><span>Saldo pendente</span><strong>{formatCurrency(view.balance.outstandingCents)}</strong></div></div>
                  <div className="invoice-responsibility"><div><span>Responsabilidade pessoal</span><strong>{formatCurrency(view.responsibility.personalResponsibilityCents)}</strong></div><div><span>Terceiros a receber</span><strong>{formatCurrency(view.responsibility.thirdPartyReceivablesCents)}</strong></div></div>
                  {view.responsibility.amountsByPerson.length > 0 && <ul className="invoice-person-splits">{view.responsibility.amountsByPerson.map((share) => {
                    const name = data.purchases.find((purchase) => purchase.personLabels?.[share.personId])?.personLabels?.[share.personId] ?? share.personId
                    return <li key={share.personId}><span>{name}</span><strong>{formatCurrency(share.amountCents)}</strong></li>
                  })}</ul>}
                  <details className="invoice-details"><summary>Ver compras que compõem a fatura ({view.installments.length})</summary><ul>{view.installments.map((installment) => {
                    const purchase = purchaseMap.get(installment.purchaseId)
                    const category = transactionCategories.expense.find((item) => item.id === purchase?.categoryId)?.label ?? 'Categoria'
                    return <li key={installment.id}><span><strong>{purchase?.description ?? installment.description}</strong><small>{installment.sequence}/{installment.count} · {category} · {formatDate(installment.occurredOn)}</small></span><span>{formatCurrency(installment.amountCents)}<small>{purchaseStatusLabels[purchase?.status ?? 'confirmed']}</small></span></li>
                  })}</ul></details>
                  {statementPayments.length > 0 && <div className="invoice-payments"><h4>Pagamentos</h4>{statementPayments.map((payment) => <div key={payment.id}><span>{paymentStatusLabel[payment.status]} · {payment.description}<small>Conta: {payment.fromAccountId}</small></span><strong>{formatCurrency(payment.amountCents)}</strong>{payment.status === 'forecast' || payment.status === 'confirmed' ? <><button type="button" className="inline-action" onClick={() => void markPaymentPaid(payment)}>Marcar como pago</button><button type="button" className="inline-action cancel-payment-action" onClick={() => void cancelPayment(payment)}>Cancelar pagamento</button></> : null}</div>)}</div>}
                  {payingStatementId === view.statement.id ? <form className="inline-payment-form" onSubmit={(event) => void recordPayment(event, view.statement)}>
                    <label>Valor pago (R$)<input required inputMode="decimal" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} placeholder="0,00" /></label>
                    <label>Conta de origem<input required maxLength={80} value={paymentAccount} onChange={(event) => setPaymentAccount(event.target.value)} placeholder="Nome livre da conta" /></label>
                    <label>Status<select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value as FinancialStatus)}><option value="paid">Pago</option><option value="confirmed">Confirmado</option><option value="forecast">Previsto</option></select></label>
                    <button className="primary-button" disabled={saving}>Registrar transferência</button><button className="secondary-button" type="button" onClick={() => setPayingStatementId(null)}>Fechar</button>
                  </form> : view.balance.status !== 'cancelled' && view.balance.outstandingCents > 0 ? <button className="invoice-pay-button" type="button" onClick={() => { setPayingStatementId(view.statement.id); setPaymentStatus('paid') }}><Icon name="arrows" />Registrar pagamento parcial ou integral</button> : null}
                </div>
              })}
            </article>
          })}
        </div>}
      </section>

      <section className="cards-panel" aria-labelledby="future-commitments-title">
        <div className="cards-section-title"><div><h2 id="future-commitments-title">Próximas competências</h2><p>Parcelas futuras permanecem nos seus próprios meses.</p></div></div>
        <div className="future-month-grid">{futureCommitments.map(({ month: futureMonth, commitmentCents }) => <article key={monthValue(futureMonth)}><span>{formatMonth(futureMonth)}</span><strong>{formatCurrency(commitmentCents)}</strong><small>Saldo comprometido nesta competência</small></article>)}</div>
      </section>

      <section className="cards-panel" aria-labelledby="receivables-title">
        <div className="cards-section-title"><div><h2 id="receivables-title">Valores de terceiros a receber</h2><p>Reembolsos vinculados às compras originais; não são receitas.</p></div></div>
        {!receivableViews.length ? <p className="cards-muted">Ainda não há valores a receber registrados.</p> : <div className="receivable-list">{receivableViews.map((row) => <article key={row.receivable.id}>
          <div className="receivable-person"><span className="person-avatar" aria-hidden="true">{row.personName.slice(0, 1).toLocaleUpperCase('pt-BR')}</span><span><strong>{row.personName}</strong><small>{row.sourceDescription}</small></span></div>
          <div><span>Valor atribuído</span><strong>{formatCurrency(row.receivable.amountCents)}</strong></div>
          <div><span>Recebido</span><strong>{formatCurrency(row.receivedCents)}</strong></div>
          <div><span>Saldo em aberto</span><strong>{formatCurrency(row.outstandingCents)}</strong></div>
          {row.outstandingCents > 0 && row.receivable.status !== 'cancelled' && row.receivable.status !== 'paid' && <button className="invoice-pay-button" type="button" onClick={() => { setReceivingId(row.receivable.id); setReceivedAmount('') }}>Registrar recebimento</button>}
          {receivingId === row.receivable.id && <form className="inline-payment-form receivable-form" onSubmit={(event) => void recordCollection(event, row.receivable)}>
            <label>Valor recebido (R$)<input required inputMode="decimal" value={receivedAmount} onChange={(event) => setReceivedAmount(event.target.value)} placeholder="0,00" /></label>
            <label>Conta de destino<input required maxLength={80} value={receivingAccount} onChange={(event) => setReceivingAccount(event.target.value)} placeholder="Nome livre da conta" /></label>
            <button className="primary-button" disabled={saving}>Confirmar recebimento</button><button className="secondary-button" type="button" onClick={() => setReceivingId(null)}>Fechar</button>
          </form>}
        </article>)}</div>}
      </section>

      {data.purchases.length > 0 && <section className="cards-panel" aria-labelledby="purchases-history-title">
        <div className="cards-section-title"><div><h2 id="purchases-history-title">Compras cadastradas</h2><p>Uma compra de origem alimenta suas parcelas sem duplicar despesas manuais.</p></div></div>
        <div className="purchase-history-list">{data.purchases.map((purchase) => <article key={purchase.id}>
          <div><strong>{purchase.description}</strong><span>{data.cards.find((item) => item.id === purchase.cardId)?.name} · {formatDate(purchase.purchasedOn)} · {purchase.installmentCount}x</span></div>
          <strong>{formatCurrency(purchase.amountCents)}</strong><span className={`invoice-status invoice-status-${purchase.status}`}>{purchaseStatusLabels[purchase.status]}</span>
          {purchase.status !== 'cancelled' && <div className="purchase-actions"><button className="edit-purchase-button" type="button" onClick={() => editPurchase(purchase)}>Editar</button><button className="cancel-purchase-button" type="button" onClick={() => void cancelPurchase(purchase)}>Cancelar compra</button></div>}
        </article>)}</div>
      </section>}
      <footer className="cards-footer">Meu Financeiro · Dados locais de prototipação · Limites disponíveis são informados manualmente.</footer>
    </div>
  )
}
