import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../components/icons/Icon'
import type { FeedbackMessage } from '../../components/feedback/FeedbackToast'
import { distributeResponsibility, type FinancialStatus, type ResponsibilityAllocation } from './domain/index.ts'
import type { PaymentMethod, TransactionRecord, TransactionStatusFilter } from './application/transactionRecords.ts'
import { createTransactionRecord, filterTransactions, getDisplayStatus, summarizeTransactions } from './application/transactionRecords.ts'
import { parseBrlToCents } from './application/moneyInput.ts'
import { LocalStorageTransactionRepository, type TransactionRepository } from './application/TransactionRepository.ts'
import { demoTransactionExamples, paymentMethodLabels, transactionCategories, transactionStatusLabels } from './data/transactionCatalog'
import './transactions.css'

type EntryKind = 'expense' | 'income'
type ResponsibilityMode = 'self' | 'shared' | 'third_party'

const dateInputValue = (date = new Date()) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
const monthInputValue = (date = new Date()) => dateInputValue(date).slice(0, 7)
const formatCurrency = (amount: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(amount / 100)
const formatDate = (date: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(`${date}T12:00:00`))

export function TransactionsPage({ onFeedback }: { onFeedback: (feedback: FeedbackMessage) => void }) {
  const [repositoryState] = useState(() => {
    try {
      return { repository: new LocalStorageTransactionRepository(window.localStorage), error: '' }
    } catch (error) {
      return { repository: null, error: error instanceof Error ? error.message : 'O armazenamento local não está disponível neste navegador.' }
    }
  })
  const repositoryRef = useRef<TransactionRepository | null>(repositoryState.repository)
  const [records, setRecords] = useState<TransactionRecord[]>([])
  const [loading, setLoading] = useState(repositoryState.repository !== null)
  const [storageError, setStorageError] = useState(repositoryState.error)
  const [formOpen, setFormOpen] = useState(false)
  const [kind, setKind] = useState<EntryKind>('expense')
  const [description, setDescription] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [amount, setAmount] = useState('')
  const [occurredOn, setOccurredOn] = useState(dateInputValue)
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | ''>('')
  const [accountLabel, setAccountLabel] = useState('')
  const [status, setStatus] = useState<FinancialStatus | ''>('')
  const [responsibilityMode, setResponsibilityMode] = useState<ResponsibilityMode>('self')
  const [ownAmount, setOwnAmount] = useState('')
  const [personName, setPersonName] = useState('')
  const [month, setMonth] = useState(monthInputValue)
  const [filterCategory, setFilterCategory] = useState('')
  const [filterKind, setFilterKind] = useState<'all' | EntryKind>('all')
  const [filterStatus, setFilterStatus] = useState<TransactionStatusFilter>('all')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const repository = repositoryRef.current
    if (!repository) return
    repository.list()
      .then(setRecords)
      .catch((error: unknown) => setStorageError(error instanceof Error ? error.message : 'Não foi possível ler os lançamentos locais.'))
      .finally(() => setLoading(false))
  }, [])

  const visibleRecords = useMemo(() => filterTransactions(records, {
    month, categoryId: filterCategory, kind: filterKind, status: filterStatus,
  }), [records, month, filterCategory, filterKind, filterStatus])
  const summary = useMemo(() => summarizeTransactions(records), [records])
  const expenseCategories = transactionCategories.expense
  const activeCategories = kind === 'expense' ? expenseCategories : transactionCategories.income

  const resetForm = () => {
    setKind('expense')
    setDescription('')
    setCategoryId('')
    setAmount('')
    setOccurredOn(dateInputValue())
    setPaymentMethod('')
    setAccountLabel('')
    setStatus('')
    setResponsibilityMode('self')
    setOwnAmount('')
    setPersonName('')
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (paymentMethod === 'credit_card') {
      onFeedback({ title: 'Fluxo de cartão em desenvolvimento', message: 'As compras no cartão serão registradas no fluxo específico de cartões e faturas.' })
      return
    }
    if (!paymentMethod || paymentMethod === 'refund' || !status || !repositoryRef.current) return
    setSaving(true)
    try {
      const amountCents = parseBrlToCents(amount)
      let allocations: ResponsibilityAllocation[] | undefined
      let personLabels: Record<string, string> | undefined
      if (kind === 'expense') {
        if (responsibilityMode === 'self') {
          allocations = [{ owner: { kind: 'self' }, amountCents }]
        } else {
          const normalizedPerson = personName.trim()
          if (!normalizedPerson) throw new TypeError('Informe o nome da pessoa responsável.')
          const personId = `local-person:${normalizedPerson.toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]+/gu, '-')}`
          personLabels = { [personId]: normalizedPerson }
          if (responsibilityMode === 'third_party') {
            allocations = [{ owner: { kind: 'third_party', personId }, amountCents }]
          } else {
            const ownCents = parseBrlToCents(ownAmount)
            if (ownCents >= amountCents) throw new RangeError('A parte própria deve ser menor que o valor total da despesa compartilhada.')
            allocations = distributeResponsibility(amountCents, [
              { owner: { kind: 'self' }, weight: ownCents },
              { owner: { kind: 'third_party', personId }, weight: amountCents - ownCents },
            ])
          }
        }
      }
      const timestamp = new Date().toISOString()
      const entryId = window.crypto.randomUUID()
      const record = createTransactionRecord({
        id: entryId,
        userId: 'local-user',
        kind,
        description,
        amountCents,
        currency: 'BRL',
        status,
        occurredOn,
        categoryId,
        allocations,
        paymentMethod,
        accountLabel,
        personLabels,
        createdAt: timestamp,
      })
      await repositoryRef.current.create(record)
      setRecords((current) => [...current, record])
      setMonth(record.entry.occurredOn.slice(0, 7))
      setFilterCategory('')
      setFilterKind('all')
      setFilterStatus('all')
      setFormOpen(false)
      resetForm()
      onFeedback({ title: 'Lançamento salvo localmente', message: 'Este registro está apenas neste navegador e ainda não foi sincronizado.' })
    } catch (error) {
      onFeedback({ title: 'Não foi possível salvar', message: error instanceof Error ? error.message : 'Revise os dados e tente novamente.' })
    } finally {
      setSaving(false)
    }
  }

  const cancelRecord = async (record: TransactionRecord) => {
    if (!repositoryRef.current || (record.entry.status !== 'forecast' && record.entry.status !== 'confirmed')) return
    const updated = { ...record, entry: { ...record.entry, status: 'cancelled' as const } }
    try {
      await repositoryRef.current.update(updated)
      setRecords((current) => current.map((item) => item.id === updated.id ? updated : item))
      onFeedback({ title: 'Lançamento cancelado', message: 'O valor foi retirado das previsões e confirmações do período.' })
    } catch (error) {
      onFeedback({ title: 'Não foi possível cancelar', message: error instanceof Error ? error.message : 'Tente novamente.' })
    }
  }

  const categoriesForFilters = [...transactionCategories.expense, ...transactionCategories.income]
  const methodOptions = kind === 'expense'
    ? (['cash', 'debit', 'pix', 'transfer', 'credit_card'] as const)
    : (['cash', 'pix', 'transfer'] as const)

  return (
    <div className="transactions-page">
      <div className="transactions-heading">
        <div>
          <p className="transactions-eyebrow">CONTROLE DO DIA A DIA</p>
          <h1>Lançamentos</h1>
          <p className="transactions-intro">Registre receitas e despesas com clareza sobre valores próprios e compartilhados.</p>
        </div>
        <button className="primary-button" type="button" aria-expanded={formOpen} aria-controls="transaction-form-panel" onClick={() => setFormOpen((open) => !open)}>
          <Icon name={formOpen ? 'close' : 'plus'} />{formOpen ? 'Fechar formulário' : 'Novo lançamento'}
        </button>
      </div>

      <div className="transaction-demo-notice" role="note">
        <span className="demo-dot" aria-hidden="true" />
        <div><strong>Armazenamento local de prototipação</strong><span>Os lançamentos ficam neste navegador, sem sincronização ou backup. Não use como registro financeiro definitivo.</span></div>
      </div>

      {storageError && <div className="transaction-error" role="alert">{storageError} Os dados existentes foram preservados.</div>}

      {formOpen && (
        <section className="transaction-form-panel" id="transaction-form-panel" aria-labelledby="transaction-form-heading">
          <div className="transaction-form-heading"><div><span className="transactions-eyebrow">NOVO REGISTRO</span><h2 id="transaction-form-heading">Adicionar lançamento</h2></div></div>
          <form onSubmit={handleSubmit}>
            <fieldset className="transaction-kind-fieldset"><legend>Tipo de lançamento</legend><div className="transaction-kind-options">
              <label className={kind === 'expense' ? 'selected' : ''}><input type="radio" name="kind" value="expense" checked={kind === 'expense'} onChange={() => { setKind('expense'); setCategoryId(''); setPaymentMethod('') }} />Despesa</label>
              <label className={kind === 'income' ? 'selected' : ''}><input type="radio" name="kind" value="income" checked={kind === 'income'} onChange={() => { setKind('income'); setCategoryId(''); setPaymentMethod(''); setResponsibilityMode('self') }} />Receita</label>
            </div></fieldset>
            <div className="transaction-fields-grid">
              <label className="field-wide">Descrição<input required maxLength={100} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Ex.: mercado, salário, conta de luz" /></label>
              <label>Categoria<select required value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">Selecione</option>{activeCategories.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
              <label>Valor (R$)<input required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0,00" aria-describedby="amount-help" /><small id="amount-help">Use vírgula para os centavos, por exemplo 125,90.</small></label>
              <label>Data<input required type="date" value={occurredOn} onChange={(event) => setOccurredOn(event.target.value)} /></label>
              <label>Forma de pagamento<select required value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as PaymentMethod | '')}><option value="">Selecione</option>{methodOptions.map((method) => <option key={method} value={method}>{paymentMethodLabels[method]}</option>)}</select></label>
              {paymentMethod === 'credit_card' ? (
                <p className="card-flow-notice field-wide" role="status">O cadastro de compras no cartão será implementado em um fluxo específico para parcelas e faturas. Nenhuma despesa será criada aqui.</p>
              ) : paymentMethod && paymentMethod !== 'cash' ? (
                <label className="field-wide">Conta utilizada<input required maxLength={60} value={accountLabel} onChange={(event) => setAccountLabel(event.target.value)} placeholder="Ex.: conta principal" /><small>Nome livre nesta etapa; o cadastro de contas ainda não está disponível.</small></label>
              ) : null}
              <label>Status<select required value={status} onChange={(event) => setStatus(event.target.value as FinancialStatus | '')}><option value="">Selecione</option><option value="forecast">Previsto</option><option value="confirmed">Confirmado</option><option value="paid">Pago</option><option value="cancelled">Cancelado</option></select></label>
              {kind === 'expense' && <div className="responsibility-field field-wide"><span className="field-label">Responsabilidade da despesa</span><div className="responsibility-options">
                <label><input type="radio" name="responsibility" checked={responsibilityMode === 'self'} onChange={() => setResponsibilityMode('self')} />Própria</label>
                <label><input type="radio" name="responsibility" checked={responsibilityMode === 'shared'} onChange={() => setResponsibilityMode('shared')} />Compartilhada</label>
                <label><input type="radio" name="responsibility" checked={responsibilityMode === 'third_party'} onChange={() => setResponsibilityMode('third_party')} />De terceiro</label>
              </div>
                {responsibilityMode !== 'self' && <label className="person-name-field">Nome da pessoa<input required maxLength={60} value={personName} onChange={(event) => setPersonName(event.target.value)} placeholder="Quem é responsável por esta parte?" /></label>}
                {responsibilityMode === 'shared' && <label className="own-share-field">Sua parte (R$)<input required inputMode="decimal" value={ownAmount} onChange={(event) => setOwnAmount(event.target.value)} placeholder="0,00" /><small>A parte da outra pessoa será calculada para fechar exatamente o valor total, em centavos.</small></label>}
                {responsibilityMode !== 'self' && <p className="responsibility-note">O rateio registra a responsabilidade. Um recebível ou cobrança não é criado automaticamente.</p>}
              </div>}
            </div>
            <div className="transaction-form-actions"><button className="secondary-button" type="button" onClick={() => { setFormOpen(false); resetForm() }}>Cancelar</button><button className="primary-button" type="submit" disabled={saving || loading || !!storageError || !paymentMethod || paymentMethod === 'credit_card'}>{saving ? 'Salvando…' : 'Salvar lançamento'}</button></div>
          </form>
        </section>
      )}

      <section className="transaction-summary" aria-labelledby="transaction-summary-heading">
        <div className="transaction-section-heading"><div><h2 id="transaction-summary-heading">Resumo dos lançamentos locais</h2><p>Acumulado dos registros cadastrados. Estados são separados, e os filtros abaixo afetam somente o histórico.</p></div><label className="period-control">Mês do histórico<input aria-label="Mês do histórico" type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label></div>
        <div className="transaction-summary-grid">
          <SummaryGroup title="Despesas" values={summary.expenses} />
          <SummaryGroup title="Receitas" values={summary.income} />
        </div>
      </section>

      <section className="transaction-history" aria-labelledby="transaction-history-heading">
        <div className="transaction-section-heading"><div><h2 id="transaction-history-heading">Histórico</h2><p>{visibleRecords.length} {visibleRecords.length === 1 ? 'registro' : 'registros'} criados neste navegador.</p></div></div>
        <div className="transaction-filters" aria-label="Filtros do histórico">
          <label>Categoria<select aria-label="Filtrar por categoria" value={filterCategory} onChange={(event) => setFilterCategory(event.target.value)}><option value="">Todas as categorias</option>{categoriesForFilters.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
          <label>Tipo<select aria-label="Filtrar por tipo" value={filterKind} onChange={(event) => setFilterKind(event.target.value as 'all' | EntryKind)}><option value="all">Receitas e despesas</option><option value="income">Receitas</option><option value="expense">Despesas</option></select></label>
          <label>Status<select aria-label="Filtrar por status" value={filterStatus} onChange={(event) => setFilterStatus(event.target.value as TransactionStatusFilter)}>{Object.entries(transactionStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {(filterCategory || filterKind !== 'all' || filterStatus !== 'all') && <button className="clear-filters" type="button" onClick={() => { setFilterCategory(''); setFilterKind('all'); setFilterStatus('all') }}>Limpar filtros</button>}
        </div>
        {loading ? <p className="transaction-empty" role="status">Carregando lançamentos locais…</p> : visibleRecords.length === 0 ? (
          <div className="transaction-empty"><span className="empty-icon"><Icon name="arrows" /></span><strong>Nenhum lançamento neste período</strong><p>Use “Novo lançamento” para adicionar um registro ou consulte os exemplos de demonstração abaixo.</p></div>
        ) : (
          <div className="transaction-table-wrap"><table className="transaction-table"><thead><tr><th scope="col">Data</th><th scope="col">Descrição</th><th scope="col">Categoria</th><th scope="col">Pagamento</th><th scope="col">Status</th><th scope="col" className="amount-column">Valor</th><th scope="col"><span className="sr-only">Ações</span></th></tr></thead><tbody>
            {visibleRecords.map((record) => {
              const entry = record.entry
              const displayStatus = getDisplayStatus(record, records)
              const isReversal = entry.kind === 'expense_reversal'
              const category = categoriesForFilters.find((item) => item.id === entry.categoryId)?.label ?? (isReversal ? 'Estorno' : 'Sem categoria')
              const cancellable = record.origin === 'user' && !isReversal && displayStatus.filter !== 'reversed' && (entry.status === 'forecast' || entry.status === 'confirmed')
              const valuePrefix = isReversal || entry.kind === 'expense' ? '−' : '+'
              return <tr key={record.id}>
                <td data-label="Data">{formatDate(entry.occurredOn)}</td>
                <td data-label="Descrição"><strong className="entry-description">{entry.description}</strong>{record.origin === 'user' && <span className="local-record-chip">Local</span>}{entry.kind === 'expense' && entry.allocations.some((allocation) => allocation.owner.kind === 'third_party') && <small className="entry-responsibility">{entry.allocations.length > 1 ? 'Compartilhada com' : 'Responsabilidade de'} {Object.values(record.personLabels ?? {}).join(', ') || 'terceiro'}</small>}</td>
                <td data-label="Categoria">{category}</td>
                <td data-label="Pagamento">{paymentMethodLabels[record.paymentMethod]}{record.accountLabel && <small className="entry-account">{record.accountLabel}</small>}</td>
                <td data-label="Status"><span className={`status-chip status-${displayStatus.filter}`}>{displayStatus.label}</span></td>
                <td data-label="Valor" className={`amount-column ${entry.kind === 'income' ? 'income-value' : ''}`}>{valuePrefix} {formatCurrency(entry.amountCents)}</td>
                <td data-label="Ações">{cancellable && <button className="cancel-entry-button" type="button" aria-label={`Cancelar ${entry.description}`} onClick={() => void cancelRecord(record)}>Cancelar</button>}</td>
              </tr>
            })}
          </tbody></table></div>
        )}
      </section>

      <section className="transaction-demo-section" aria-labelledby="demo-examples-heading">
        <div className="transaction-section-heading"><div><span className="transactions-eyebrow">CONTEÚDO FICTÍCIO</span><h2 id="demo-examples-heading">Exemplos de demonstração</h2><p>Estes exemplos são apenas ilustrativos. Não são lançamentos cadastrados e não entram nos resumos.</p></div><span className="demo-only-chip">Demonstração</span></div>
        <ul className="demo-example-list">{demoTransactionExamples.map((example) => <li key={example.description}><span className="demo-example-date">{formatDate(example.date)}</span><strong>{example.description}</strong><span>{example.category}</span><span className="demo-example-type">{example.type}</span><span className="demo-example-amount">{example.amount}</span><span className="status-chip status-demo">{example.status}</span></li>)}</ul>
      </section>
    </div>
  )
}

function SummaryGroup({ title, values }: { title: string; values: { forecast: number; confirmed: number; paid: number } }) {
  return <div className="transaction-summary-group"><h3>{title}</h3><dl>
    <div><dt><span className="summary-state-dot dot-forecast" />Previsto</dt><dd>{formatCurrency(values.forecast)}</dd></div>
    <div><dt><span className="summary-state-dot dot-confirmed" />Confirmado</dt><dd>{formatCurrency(values.confirmed)}</dd></div>
    <div><dt><span className="summary-state-dot dot-paid" />Pago</dt><dd>{formatCurrency(values.paid)}</dd></div>
  </dl></div>
}
