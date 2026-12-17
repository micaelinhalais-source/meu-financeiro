import {
  buildCardStatements,
  calculateCardStatementBalance,
  createInstallmentSchedule,
  createPurchaseReceivables,
  calculateReceivableBalance,
  calculatePayableBalance,
  createExpenseEntry,
  createExpenseReceivables,
  createExpenseReversal,
  getCardCycleDates,
  generateRecurringOccurrences,
  createRecurringOccurrence,
  mergeRecurringExpenseChange,
  positiveCents,
  sumCents,
  summarizeLedgerByStatus,
  validateCreditCard,
  validateResponsibilityAllocations,
  validateRecurringExpense,
  type CardInstallment,
  type CardPurchase,
  type CardStatement,
  type CardStatementPayment,
  type CreditCard,
  type ExpenseEntry,
  type ExpenseReversalEntry,
  type LedgerEntry,
  type Receivable,
  type ReceivableCollectionEntry,
  type PayablePaymentEntry,
  type RecurringExpense,
  type RecurringOccurrence,
} from '../domain/index.ts'
import type { KeyValueStorage, TransactionRepository } from './TransactionRepository.ts'
import type { TransactionRecord } from './transactionRecords.ts'

export interface CardPurchaseRegistrationOptions {
  asOf: string
  recordedAt: string
  receivableDueOn?: string
}

export interface CardPurchaseBundle {
  purchase: CardPurchase
  installments: CardInstallment[]
  statements: CardStatement[]
  receivables: Receivable[]
}

export interface FinancialRepository extends TransactionRepository {
  listAuditLog(): Promise<RepositoryAuditEvent[]>
  listLedgerEntries(): Promise<LedgerEntry[]>
  listCreditCards(): Promise<CreditCard[]>
  createCreditCard(card: CreditCard): Promise<void>
  updateCreditCard(card: CreditCard): Promise<void>
  listCardPurchases(cardId?: string): Promise<CardPurchase[]>
  listCardStatements(cardId?: string): Promise<CardStatement[]>
  listCardPayments(statementId?: string): Promise<CardStatementPayment[]>
  listReceivables(): Promise<Receivable[]>
  listReceivableCollections(receivableId?: string): Promise<ReceivableCollectionEntry[]>
  registerCardPurchase(purchase: CardPurchase, options: CardPurchaseRegistrationOptions): Promise<CardPurchaseBundle>
  updateCardPurchase(purchase: CardPurchase, options: Pick<CardPurchaseRegistrationOptions, 'asOf'>): Promise<CardPurchaseBundle>
  cancelCardPurchase(purchaseId: string, asOf: string): Promise<void>
  updateCardStatementPayment(payment: CardStatementPayment): Promise<void>
  recordCardStatementPayment(payment: CardStatementPayment): Promise<void>
  recordReceivableCollection(collection: ReceivableCollectionEntry): Promise<void>
  updateReceivableCollection(collection: ReceivableCollectionEntry): Promise<void>
  listPayablePayments(occurrenceId?: string): Promise<PayablePaymentEntry[]>
  recordRecurringOccurrencePayment(occurrenceId: string, payment: PayablePaymentEntry): Promise<void>
  reverseRecurringOccurrenceExpense(occurrenceId: string, reversalId: string, amountCents: number, occurredOn: string): Promise<ExpenseReversalEntry>
  registerRecurringOccurrenceCardPurchase(occurrenceId: string, purchase: CardPurchase, options: CardPurchaseRegistrationOptions): Promise<CardPurchaseBundle>
  listRecurringExpenses(): Promise<RecurringExpense[]>
  listRecurringOccurrences(recurringExpenseId?: string): Promise<RecurringOccurrence[]>
  createRecurringExpense(expense: RecurringExpense): Promise<void>
  updateRecurringExpense(expense: RecurringExpense): Promise<void>
  cancelRecurringExpense(id: string, asOf: string): Promise<void>
  generateOccurrences(expenseId: string, throughOn: string): Promise<RecurringOccurrence[]>
  updateRecurringOccurrence(occurrence: RecurringOccurrence, asOf: string): Promise<void>
  updateFutureOccurrences(expenseId: string, fromOn: string, changes: { expectedAmountCents?: number; dueDay?: number }, asOf: string): Promise<RecurringOccurrence[]>
  cancelRecurringOccurrence(id: string, asOf: string): Promise<void>
  recoverFromPreviousSnapshot(): Promise<void>
  recoverFromLegacySnapshot(): Promise<void>
}

interface FinancialSnapshot {
  version: 3
  auditLog?: RepositoryAuditEvent[]
  transactions: TransactionRecord[]
  ledgerMovements: LedgerEntry[]
  creditCards: CreditCard[]
  cardPurchases: CardPurchase[]
  cardStatements: CardStatement[]
  receivables: Receivable[]
  recurringExpenses: RecurringExpense[]
  recurringOccurrences: RecurringOccurrence[]
}

export interface RepositoryAuditEvent {
  id: string
  entityType: 'card_purchase' | 'card_installment' | 'card_payment' | 'receivable' | 'recurring_occurrence'
  entityId: string
  action: 'updated' | 'cancelled' | 'status_changed' | 'collection_recorded' | 'settled' | 'reversed' | 'reopened'
  occurredAt: string
  fromStatus?: string
  toStatus?: string
}

const SNAPSHOT_KEY = 'meu-financeiro:financial-data:v3'
const PREVIOUS_SNAPSHOT_KEY = 'meu-financeiro:financial-data:v2'
const LEGACY_TRANSACTIONS_KEY = 'meu-financeiro:transactions:v1'
const INVALID_SNAPSHOT_BACKUP_KEY = 'meu-financeiro:financial-data:v3:recovery-backup'
const SNAPSHOT_INITIALIZED_KEY = 'meu-financeiro:financial-data:v3:initialized'
const SNAPSHOT_INITIALIZED_VALUE = 'true'

function emptySnapshot(): FinancialSnapshot {
  return {
    version: 3,
    auditLog: [],
    transactions: [],
    ledgerMovements: [],
    creditCards: [],
    cardPurchases: [],
    cardStatements: [],
    receivables: [],
    recurringExpenses: [],
    recurringOccurrences: [],
  }
}

const V2_FIELDS = ['version', 'auditLog', 'transactions', 'ledgerMovements', 'creditCards', 'cardPurchases', 'cardStatements', 'receivables'] as const
const V3_FIELDS = [...V2_FIELDS, 'recurringExpenses', 'recurringOccurrences'] as const

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key))
}

function financialDataProjection(value: unknown) {
  if (!isObject(value)) return undefined
  return {
    auditLog: value.auditLog ?? [],
    transactions: value.transactions,
    ledgerMovements: value.ledgerMovements,
    creditCards: value.creditCards,
    cardPurchases: value.cardPurchases,
    cardStatements: value.cardStatements,
    receivables: value.receivables,
  }
}

function migrateV2ForRecovery(value: unknown): FinancialSnapshot | undefined {
  if (!isObject(value) || value.version !== 2 || !hasOnlyKeys(value, V2_FIELDS)) return undefined
  const migrated: unknown = { ...value, version: 3, recurringExpenses: [], recurringOccurrences: [] }
  return isSnapshot(migrated) ? migrated : undefined
}

function isEmptyRecurrenceData(value: Record<string, unknown>): boolean {
  return (value.recurringExpenses === undefined || Array.isArray(value.recurringExpenses) && value.recurringExpenses.length === 0) &&
    (value.recurringOccurrences === undefined || Array.isArray(value.recurringOccurrences) && value.recurringOccurrences.length === 0)
}

function recoverableFromV2(current: unknown, previous: unknown): FinancialSnapshot | undefined {
  const recovered = migrateV2ForRecovery(previous)
  if (!recovered || !isObject(current) || current.version !== 3 || !hasOnlyKeys(current, V3_FIELDS) ||
    !isEmptyRecurrenceData(current)) return undefined
  const requiredArrays = ['transactions', 'ledgerMovements', 'creditCards', 'cardPurchases', 'cardStatements', 'receivables']
  if (!requiredArrays.every((key) => Array.isArray(current[key]))) return undefined
  if (JSON.stringify(financialDataProjection(current)) !== JSON.stringify(financialDataProjection(recovered))) return undefined
  return recovered
}

function recoverableFromV1(current: unknown, legacyRecords: unknown, previous: unknown): FinancialSnapshot | undefined {
  if (!Array.isArray(legacyRecords) || !legacyRecords.every((record) => isTransactionRecord(record) && record.origin === 'user')) return undefined
  const recovered = { ...emptySnapshot(), transactions: legacyRecords as TransactionRecord[] }
  if (!isSnapshot(recovered) || !isObject(current) || current.version !== 3 || !hasOnlyKeys(current, V3_FIELDS) ||
    !isEmptyRecurrenceData(current)) return undefined
  const requiredArrays = ['transactions', 'ledgerMovements', 'creditCards', 'cardPurchases', 'cardStatements', 'receivables']
  if (!requiredArrays.every((key) => Array.isArray(current[key]))) return undefined
  if (JSON.stringify(financialDataProjection(current)) !== JSON.stringify(financialDataProjection(recovered))) return undefined
  if (previous !== null) {
    const previousV2 = migrateV2ForRecovery(previous)
    if (!previousV2 || JSON.stringify(financialDataProjection(previousV2)) !== JSON.stringify(financialDataProjection(recovered))) return undefined
  }
  return recovered
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [, year, month, day] = match.map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function assertIds(items: readonly { id: string }[], name: string) {
  const ids = new Set<string>()
  for (const item of items) {
    if (!isText(item.id) || ids.has(item.id)) throw new Error(name + ' contain a missing or duplicate ID.')
    ids.add(item.id)
  }
}

function isTransactionRecord(value: unknown): value is TransactionRecord {
  if (!isObject(value) || !isObject(value.entry)) return false
  const record = value as unknown as TransactionRecord
  const entry = record.entry
  if (record.origin !== 'user' && record.origin !== 'card') return false
  if (typeof record.id !== 'string' || !record.id || entry.id !== record.id) return false
  if (!['expense', 'income', 'expense_reversal'].includes(entry.kind)) return false
  if (!['forecast', 'confirmed', 'paid', 'cancelled'].includes(entry.status)) return false
  if (!['cash', 'debit', 'pix', 'transfer', 'credit_card', 'refund'].includes(record.paymentMethod)) return false
  if (!isText(entry.userId) || !isText(entry.description) || !isDate(entry.occurredOn) ||
    typeof entry.categoryId !== 'string' || !isText(record.createdAt) || entry.currency !== 'BRL') return false
  if (record.origin === 'user' && record.paymentMethod === 'credit_card') return false
  if (record.origin === 'card' && (entry.kind !== 'expense' || entry.source?.kind !== 'card_installment' || record.paymentMethod !== 'credit_card')) return false
  try {
    positiveCents(entry.amountCents)
    if (entry.kind === 'expense' || entry.kind === 'expense_reversal') validateResponsibilityAllocations(entry.amountCents, entry.allocations)
    if (record.origin === 'card') {
      const installment = entry as CardInstallment
      if (!isText(installment.purchaseId) || !isText(installment.cardId) || !isObject(installment.billingMonth) ||
        !Number.isSafeInteger(installment.sequence) ||
        !Number.isSafeInteger(installment.count) || installment.sequence < 1 || installment.sequence > installment.count ||
        !Number.isInteger(installment.billingMonth.year) || !Number.isInteger(installment.billingMonth.month) ||
        !isDate(installment.dueOn) || installment.source?.id !== installment.purchaseId ||
        installment.accountId !== installment.cardId) return false
    }
  } catch {
    return false
  }
  return true
}

function isCard(value: unknown): value is CreditCard {
  if (!isObject(value) || value.kind !== 'credit_card' || value.currency !== 'BRL') return false
  try {
    validateCreditCard(value as unknown as CreditCard)
    return true
  } catch {
    return false
  }
}

function isSnapshot(value: unknown): value is FinancialSnapshot {
  if (!isObject(value) || value.version !== 3) return false
  const arrays = ['transactions', 'ledgerMovements', 'creditCards', 'cardPurchases', 'cardStatements', 'receivables', 'recurringExpenses', 'recurringOccurrences'] as const
  if (!arrays.every((key) => Array.isArray(value[key]))) return false
  if (value.auditLog !== undefined) {
    if (!Array.isArray(value.auditLog) || !value.auditLog.every((event) =>
      isObject(event) && isText(event.id) && isText(event.entityId) && isDate(event.occurredAt) &&
      ['card_purchase', 'card_installment', 'card_payment', 'receivable', 'recurring_occurrence'].includes(String(event.entityType)) &&
      ['updated', 'cancelled', 'status_changed', 'collection_recorded', 'settled', 'reversed', 'reopened'].includes(String(event.action)))) return false
    const auditIds = new Set<string>()
    for (const event of value.auditLog as { id: string }[]) {
      if (auditIds.has(event.id)) return false
      auditIds.add(event.id)
    }
  }
  const snapshot = value as unknown as FinancialSnapshot
  if (!snapshot.transactions.every(isTransactionRecord) || !snapshot.creditCards.every(isCard)) return false
  try {
    assertIds(snapshot.transactions, 'Transactions')
    assertIds(snapshot.ledgerMovements, 'Ledger movements')
    assertIds(snapshot.creditCards, 'Cards')
    assertIds(snapshot.cardPurchases, 'Purchases')
    assertIds(snapshot.cardStatements, 'Statements')
    assertIds(snapshot.receivables, 'Receivables')
    assertIds(snapshot.recurringExpenses, 'Recurring expenses')
    assertIds(snapshot.recurringOccurrences, 'Recurring occurrences')
    const ledgerIds = new Set(snapshot.transactions.map((record) => record.id))
    for (const movement of snapshot.ledgerMovements) {
      if (!isObject(movement) || !isText(movement.id) || !isText(movement.userId) ||
        !isText(movement.description) || movement.currency !== 'BRL' || !isDate(movement.occurredOn) ||
        !['forecast', 'confirmed', 'paid', 'cancelled'].includes(String(movement.status))) return false
      positiveCents(movement.amountCents as number)
      if (ledgerIds.has(movement.id)) return false
      ledgerIds.add(movement.id)
      if (movement.kind === 'transfer' && movement.purpose === 'card_statement_payment') {
        if (!isText(movement.fromAccountId) || !isText(movement.cardId) || !isText(movement.statementId)) return false
      } else if (movement.kind === 'transfer' && movement.purpose === 'payable_settlement') {
        if (!isText(movement.occurrenceId) || !['cash', 'pix', 'transfer'].includes(String(movement.paymentMethod)) ||
          (movement.accountLabel !== undefined && !isText(movement.accountLabel)) || movement.status !== 'paid') return false
      } else if (movement.kind === 'receivable_collection') {
        if (!isText(movement.accountId) || !isText(movement.receivableId)) return false
      } else if (movement.kind === 'transfer' && movement.purpose === 'account_transfer') {
        if (!isText(movement.fromAccountId) || !isText(movement.toAccountId)) return false
      } else return false
    }
    const cards = new Map(snapshot.creditCards.map((card) => [card.id, card]))
    const purchases = new Map<string, CardPurchase>()
    for (const purchase of snapshot.cardPurchases) {
      if (!isObject(purchase) || !isText(purchase.id) || !isText(purchase.userId) || !isText(purchase.cardId) ||
        !isText(purchase.description) || !isText(purchase.categoryId) || !isDate(purchase.purchasedOn) ||
        purchase.currency !== 'BRL' || !['forecast', 'confirmed', 'cancelled'].includes(String(purchase.status)) ||
        !Number.isSafeInteger(purchase.installmentCount) ||
        (purchase.sourceOccurrenceId !== undefined && !isText(purchase.sourceOccurrenceId)) ||
        (purchase.personLabels !== undefined && (!isObject(purchase.personLabels) ||
          !Object.values(purchase.personLabels).every(isText)))) return false
      positiveCents(purchase.amountCents)
      validateResponsibilityAllocations(purchase.amountCents, purchase.allocations)
      const card = cards.get(purchase.cardId)
      if (!card || card.userId !== purchase.userId || (purchase.installmentCount as number) < 1 ||
        (purchase.installmentCount as number) > purchase.amountCents) return false
      purchases.set(purchase.id, purchase)
    }
    const installments: CardInstallment[] = []
    const installmentIds = new Set<string>()
    for (const record of snapshot.transactions) {
      if (record.origin !== 'card') continue
      const installment = asInstallment(record)
      if (!installment || installmentIds.has(installment.id)) return false
      const purchase = purchases.get(installment.purchaseId)
      const card = cards.get(installment.cardId)
      if (!purchase || !card || purchase.cardId !== installment.cardId || purchase.userId !== installment.userId) return false
      installmentIds.add(installment.id)
      installments.push(installment)
    }
    for (const purchase of snapshot.cardPurchases) {
      const expected = createInstallmentSchedule(purchase, cards.get(purchase.cardId)!)
      const actual = installments.filter((item) => item.purchaseId === purchase.id).sort((a, b) => a.sequence - b.sequence)
      if (actual.length !== expected.length || actual.some((item, index) => JSON.stringify(item) !== JSON.stringify(expected[index]))) return false
    }
    const statements = new Map<string, CardStatement>()
    const assignedInstallments = new Set<string>()
    const assignedAdditionalExpenses = new Set<string>()
    for (const statement of snapshot.cardStatements) {
      if (!isObject(statement) || !isText(statement.id) || !isText(statement.cardId) ||
        !isObject(statement.billingMonth) || !Number.isInteger(statement.billingMonth.year) ||
        !Number.isInteger(statement.billingMonth.month) || !isDate(statement.closingOn) || !isDate(statement.dueOn) ||
        !Array.isArray(statement.installmentIds) || !statement.installmentIds.every(isText) ||
        !Array.isArray(statement.additionalExpenseEntryIds) || !statement.additionalExpenseEntryIds.every(isText) ||
        !['forecast', 'open', 'closed', 'cancelled'].includes(String(statement.status))) return false
      const card = cards.get(statement.cardId)
      if (!card) return false
      const expectedId = 'statement:' + statement.cardId + ':' +
        String(statement.billingMonth.year).padStart(4, '0') + '-' + String(statement.billingMonth.month).padStart(2, '0')
      if (statement.id !== expectedId) return false
      const dates = getCardCycleDates(card, statement.billingMonth)
      if (statement.closingOn !== dates.closingOn || statement.dueOn !== dates.dueOn) return false
      const localExpenseIds = new Set<string>()
      for (const id of statement.installmentIds) {
        const installment = installments.find((item) => item.id === id)
        if (!installment || assignedInstallments.has(id) || installment.cardId !== statement.cardId ||
          installment.billingMonth.year !== statement.billingMonth.year || installment.billingMonth.month !== statement.billingMonth.month) return false
        assignedInstallments.add(id)
      }
      for (const id of statement.additionalExpenseEntryIds) {
        if (localExpenseIds.has(id) || assignedAdditionalExpenses.has(id)) return false
        localExpenseIds.add(id)
        const record = snapshot.transactions.find((item) => item.id === id && item.origin === 'user')
        if (!record || record.entry.kind !== 'expense' || record.entry.accountId !== card.id) return false
        assignedAdditionalExpenses.add(id)
      }
      statements.set(statement.id, statement)
    }
    if (installments.some((item) => !assignedInstallments.has(item.id))) return false
    if (snapshot.transactions.some((record) => record.origin === 'user' && record.entry.kind === 'expense' &&
      record.entry.accountId && cards.has(record.entry.accountId) && !assignedAdditionalExpenses.has(record.id))) return false
    const payments: CardStatementPayment[] = []
    const collections: ReceivableCollectionEntry[] = []
    const payablePayments: PayablePaymentEntry[] = []
    for (const movement of snapshot.ledgerMovements) {
      if (movement.kind === 'transfer' && movement.purpose === 'card_statement_payment') {
        const statement = statements.get(movement.statementId)
        const card = cards.get(movement.cardId)
        if (!statement || statement.cardId !== movement.cardId || !card || card.userId !== movement.userId) return false
        payments.push(movement)
      }
      if (movement.kind === 'receivable_collection') collections.push(movement)
      if (movement.kind === 'transfer' && movement.purpose === 'payable_settlement') payablePayments.push(movement)
    }
    const additionalExpenses = snapshot.transactions.flatMap((record) =>
      record.origin === 'user' && record.entry.kind === 'expense' ? [record.entry] : [],
    )
    for (const statement of snapshot.cardStatements) {
      calculateCardStatementBalance(statement, installments.filter((item) => item.cardId === statement.cardId), payments, additionalExpenses)
    }
    const receivables = new Map<string, Receivable>()
    for (const value of snapshot.receivables) {
      if (!isObject(value) || !isText(value.id) || !isText(value.userId) || !isText(value.personId) ||
        !['forecast', 'confirmed', 'paid', 'cancelled'].includes(String(value.status)) ||
        (Boolean(value.sourceEntryId) === Boolean(value.sourcePurchaseId)) ||
        (value.dueOn !== undefined && !isDate(value.dueOn))) return false
      positiveCents(value.amountCents)
      const source = value.sourcePurchaseId
        ? purchases.get(value.sourcePurchaseId)
        : snapshot.transactions.find((record) => record.id === value.sourceEntryId && record.entry.kind === 'expense')?.entry as ExpenseEntry | undefined
      if (!source) return false
      const siblings = snapshot.receivables.filter((item) =>
        item.sourceEntryId === value.sourceEntryId && item.sourcePurchaseId === value.sourcePurchaseId,
      )
      calculateReceivableBalance(value, source, siblings, collections.filter((item) => item.receivableId === value.id))
      receivables.set(value.id, value)
    }
    if (collections.some((item) => !receivables.has(item.receivableId))) return false
    const recurringExpenses = new Map<string, RecurringExpense>()
    for (const expense of snapshot.recurringExpenses) {
      validateRecurringExpense(expense)
      recurringExpenses.set(expense.id, expense)
    }
    const occurrenceDates = new Set<string>()
    const occurrences = new Map<string, RecurringOccurrence>()
    const linkedOccurrenceSources = new Set<string>()
    for (const occurrence of snapshot.recurringOccurrences) {
      if (!isObject(occurrence) || !isText(occurrence.id) || !isText(occurrence.recurringExpenseId) ||
        !isDate(occurrence.scheduledOn) || !isText(occurrence.description) || !isText(occurrence.categoryId) || !isDate(occurrence.dueOn) ||
        !['forecast', 'confirmed', 'paid', 'cancelled'].includes(String(occurrence.status))) return false
      const expense = recurringExpenses.get(occurrence.recurringExpenseId)
      if (!expense || occurrence.scheduledOn < expense.nextDueOn || occurrence.id !== `occurrence:${expense.id}:${occurrence.scheduledOn}`) return false
      const dateKey = `${expense.id}:${occurrence.scheduledOn}`
      if (occurrenceDates.has(dateKey)) return false
      occurrenceDates.add(dateKey)
      if (occurrence.expectedAmountCents !== undefined) positiveCents(occurrence.expectedAmountCents)
      if (expense.amountMode === 'fixed' && occurrence.amountCents === undefined) return false
      if (occurrence.amountCents !== undefined) {
        positiveCents(occurrence.amountCents)
        if (!Array.isArray(occurrence.allocations)) return false
        validateResponsibilityAllocations(occurrence.amountCents, occurrence.allocations)
      } else if (occurrence.allocations !== undefined) return false
      if (occurrence.actualSource) {
        if (!isObject(occurrence.actualSource) || !isText(occurrence.actualSource.id)) return false
        const sourceKey = `${occurrence.actualSource.kind}:${occurrence.actualSource.id}`
        if (linkedOccurrenceSources.has(sourceKey)) return false
        linkedOccurrenceSources.add(sourceKey)
        if (occurrence.actualSource.kind === 'ledger_entry') {
          if (!snapshot.transactions.some((item) => item.id === occurrence.actualSource!.id)) return false
        } else if (occurrence.actualSource.kind === 'card_purchase') {
          if (!purchases.has(occurrence.actualSource.id)) return false
        } else return false
      }
      if (occurrence.statusBeforeSettlement !== undefined && !['forecast', 'confirmed'].includes(occurrence.statusBeforeSettlement)) return false
      if (occurrence.statusBeforeSettlement !== undefined && occurrence.actualSource?.kind !== 'card_purchase') return false
      occurrences.set(occurrence.id, occurrence)
    }

    const activeCardPurchaseByOccurrence = new Set<string>()
    for (const purchase of snapshot.cardPurchases) {
      if (!purchase.sourceOccurrenceId) continue
      const occurrence = occurrences.get(purchase.sourceOccurrenceId)
      if (!occurrence) return false
      if (purchase.status !== 'cancelled') {
        const recurringExpense = recurringExpenses.get(occurrence.recurringExpenseId)
        if (purchase.status !== 'confirmed' || occurrence.status !== 'paid' || occurrence.actualSource?.kind !== 'card_purchase' ||
          occurrence.actualSource.id !== purchase.id || occurrence.statusBeforeSettlement === undefined ||
          purchase.userId !== recurringExpense?.userId ||
          purchase.categoryId !== occurrence.categoryId ||
          occurrence.amountCents !== purchase.amountCents || JSON.stringify(occurrence.allocations) !== JSON.stringify(purchase.allocations)) return false
        if (activeCardPurchaseByOccurrence.has(occurrence.id)) return false
        activeCardPurchaseByOccurrence.add(occurrence.id)
      }
    }

    const occurrenceExpenses = new Map<string, ExpenseEntry>()
    for (const record of snapshot.transactions) {
      if (record.entry.kind !== 'expense' || record.entry.source?.kind !== 'recurring_occurrence') continue
      const occurrence = occurrences.get(record.entry.source.id)
      if (!occurrence || record.origin !== 'user' || record.id !== `payable-expense:${occurrence.id}` ||
        record.entry.userId !== recurringExpenses.get(occurrence.recurringExpenseId)?.userId ||
        occurrence.actualSource?.kind !== 'ledger_entry' || occurrence.actualSource.id !== record.id ||
        record.entry.amountCents !== occurrence.amountCents || JSON.stringify(record.entry.allocations) !== JSON.stringify(occurrence.allocations) ||
        record.entry.dueOn !== occurrence.dueOn || record.entry.categoryId !== occurrence.categoryId ||
        record.entry.description !== occurrence.description) return false
      if (occurrenceExpenses.has(occurrence.id)) return false
      occurrenceExpenses.set(occurrence.id, record.entry)
    }
    for (const occurrence of occurrences.values()) {
      const expense = occurrenceExpenses.get(occurrence.id)
      const occurrencePurchase = occurrence.actualSource?.kind === 'card_purchase'
        ? purchases.get(occurrence.actualSource.id)
        : undefined
      if (occurrence.actualSource?.kind === 'ledger_entry') {
        if (!expense || !occurrence.amountCents || !occurrence.allocations) return false
        const payments = payablePayments.filter((payment) => payment.occurrenceId === occurrence.id)
        const balance = calculatePayableBalance(expense, occurrence.id, payments)
        if (occurrence.status === 'cancelled') {
          if (expense.status !== 'cancelled' || balance.paidCents > 0) return false
        } else if (occurrence.status !== (balance.outstandingCents === 0 ? 'paid' : 'confirmed') ||
          expense.status !== (balance.outstandingCents === 0 ? 'paid' : 'confirmed')) return false
        const expectedReceivables = createExpenseReceivables(expense, occurrence.dueOn)
        const actualReceivables = snapshot.receivables.filter((item) => item.sourceEntryId === expense.id)
        if (expectedReceivables.length !== actualReceivables.length || expectedReceivables.some((expected) => {
          const actual = actualReceivables.find((item) => item.id === expected.id)
          return !actual || actual.personId !== expected.personId || actual.amountCents !== expected.amountCents ||
          actual.sourcePurchaseId !== undefined || actual.userId !== expected.userId ||
          (occurrence.status === 'cancelled' && actual.status !== 'cancelled')
        })) return false
      } else if (expense || payablePayments.some((payment) => payment.occurrenceId === occurrence.id)) return false
      if (occurrence.actualSource?.kind === 'card_purchase' && (!occurrencePurchase || occurrencePurchase.status !== 'confirmed' ||
        occurrencePurchase.sourceOccurrenceId !== occurrence.id)) return false
      if (occurrence.statusBeforeSettlement !== undefined && occurrence.actualSource?.kind !== 'card_purchase') return false
    }
    if (payablePayments.some((payment) => !occurrences.has(payment.occurrenceId))) return false
    summarizeLedgerByStatus([...snapshot.transactions.map((record) => record.entry), ...snapshot.ledgerMovements])
    return true
  } catch {
    return false
  }
}

function asInstallment(record: TransactionRecord): CardInstallment | undefined {
  if (record.origin !== 'card' || record.entry.kind !== 'expense' || record.entry.source?.kind !== 'card_installment') return undefined
  return record.entry as CardInstallment
}

function cardPayments(snapshot: FinancialSnapshot): CardStatementPayment[] {
  return snapshot.ledgerMovements.filter((entry): entry is CardStatementPayment =>
    entry.kind === 'transfer' && entry.purpose === 'card_statement_payment',
  )
}

export class LocalFinancialRepository implements FinancialRepository {
  private readonly storage: KeyValueStorage

  constructor(storage: KeyValueStorage) {
    this.storage = storage
  }

  private ensureInitializationEvidence(): void {
    try {
      if (this.storage.getItem(SNAPSHOT_INITIALIZED_KEY) === SNAPSHOT_INITIALIZED_VALUE) return
      this.storage.setItem(SNAPSHOT_INITIALIZED_KEY, SNAPSHOT_INITIALIZED_VALUE)
      if (this.storage.getItem(SNAPSHOT_INITIALIZED_KEY) !== SNAPSHOT_INITIALIZED_VALUE) {
        throw new Error('Initialization evidence could not be verified after writing.')
      }
    } catch (error) {
      throw new Error('Financial snapshot initialization could not be recorded safely. Existing data was preserved.', { cause: error })
    }
  }

  private write(snapshot: FinancialSnapshot, expectedSnapshot?: FinancialSnapshot | null) {
    if (!isSnapshot(snapshot)) throw new Error('O novo snapshot falhou na validação e não foi gravado.')
    try {
      if (expectedSnapshot !== undefined) {
        const stored = this.storage.getItem(SNAPSHOT_KEY)
        if (expectedSnapshot === null && stored !== null) {
          throw new Error('O snapshot mudou desde a leitura. Recarregue os dados e tente novamente.')
        }
        let matches = false
        if (stored && expectedSnapshot) {
          try {
            const parsed = JSON.parse(stored) as FinancialSnapshot
            matches = JSON.stringify({ ...parsed, auditLog: parsed.auditLog ?? [] }) === JSON.stringify(expectedSnapshot)
          } catch {
            matches = false
          }
        }
        const wasEmptyRead = expectedSnapshot !== null && stored === null && expectedSnapshot.transactions.length === 0 &&
          expectedSnapshot.ledgerMovements.length === 0 && expectedSnapshot.creditCards.length === 0 &&
          expectedSnapshot.cardPurchases.length === 0 && expectedSnapshot.cardStatements.length === 0 &&
          expectedSnapshot.receivables.length === 0 && expectedSnapshot.recurringExpenses.length === 0 &&
          expectedSnapshot.recurringOccurrences.length === 0 && (expectedSnapshot.auditLog?.length ?? 0) === 0
        if (expectedSnapshot !== null && !matches && !wasEmptyRead) {
          throw new Error('O snapshot mudou desde a leitura. Recarregue os dados e tente novamente.')
        }
      }
      this.storage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot))
      this.ensureInitializationEvidence()
    } catch (error) {
      if (error instanceof Error && (error.message.includes('mudou desde a leitura') || error.message.includes('falhou na validação') ||
        error.message.includes('initialization could not be recorded'))) throw error
      throw new Error('Não foi possível gravar o snapshot financeiro local. O armazenamento anterior foi preservado.', { cause: error })
    }
  }

  private read(): FinancialSnapshot {
    let current: string | null
    try {
      current = this.storage.getItem(SNAPSHOT_KEY)
    } catch (error) {
      throw new Error('Não foi possível ler o armazenamento financeiro local.', { cause: error })
    }
    if (current !== null) {
      if (current.length === 0) {
        throw new Error('The financial snapshot is empty and may have been truncated. No older snapshot was loaded.')
      }
      let parsed: unknown
      try { parsed = JSON.parse(current) } catch {
        throw new Error('O armazenamento financeiro local está inválido e não foi alterado.')
      }
      if (!isSnapshot(parsed)) throw new Error('O armazenamento financeiro local contém dados incompatíveis e não foi alterado.')
      this.ensureInitializationEvidence()
      summarizeLedgerByStatus([...parsed.transactions.map((record) => record.entry), ...parsed.ledgerMovements])
      return parsed.auditLog ? parsed : { ...parsed, auditLog: [] }
    }

    let initializationEvidence: string | null
    try { initializationEvidence = this.storage.getItem(SNAPSHOT_INITIALIZED_KEY) } catch (error) {
      throw new Error('Could not verify whether the financial snapshot was initialized before.', { cause: error })
    }
    if (initializationEvidence !== null) {
      throw new Error('The v3 snapshot is missing after prior initialization. Older snapshots were preserved and automatic migration is blocked.')
    }

    let previous: string | null
    try { previous = this.storage.getItem(PREVIOUS_SNAPSHOT_KEY) } catch (error) {
      throw new Error('Falha ao ler o snapshot financeiro anterior.', { cause: error })
    }
    let legacy: string | null
    try { legacy = this.storage.getItem(LEGACY_TRANSACTIONS_KEY) } catch (error) {
      throw new Error('Falha ao ler os lançamentos locais antigos.', { cause: error })
    }
    if (previous !== null || legacy !== null) {
      throw new Error('Older financial data exists but there is no v3 initialization evidence. First migration cannot be distinguished safely from v3 loss; all sources were preserved.')
    }
    const initialized = emptySnapshot()
    this.write(initialized, null)
    return initialized
  }
  private appendAudit(
    snapshot: FinancialSnapshot,
    event: Omit<RepositoryAuditEvent, 'id'>,
  ): RepositoryAuditEvent[] {
    const auditLog = snapshot.auditLog ?? []
    const usedIds = new Set(auditLog.map((item) => item.id))
    let sequence = auditLog.length + 1
    let id = 'audit:' + String(sequence).padStart(8, '0')
    while (usedIds.has(id)) {
      sequence += 1
      id = 'audit:' + String(sequence).padStart(8, '0')
    }
    return [...auditLog, { ...event, id }]
  }

  private preserveAndRecover(current: string, sourceKey: string, source: string, recovered: FinancialSnapshot): void {
    const backup = this.storage.getItem(INVALID_SNAPSHOT_BACKUP_KEY)
    if (backup !== null && backup !== current) throw new Error('An existing recovery backup will not be overwritten.')
    if (backup === null) {
      try { this.storage.setItem(INVALID_SNAPSHOT_BACKUP_KEY, current) } catch (error) {
        throw new Error('Could not preserve the invalid snapshot; recovery was not attempted.', { cause: error })
      }
    }
    if (this.storage.getItem(SNAPSHOT_KEY) !== current || this.storage.getItem(sourceKey) !== source) {
      throw new Error('A snapshot changed during recovery; no financial data was overwritten.')
    }
    try { this.storage.setItem(SNAPSHOT_KEY, JSON.stringify(recovered)) } catch (error) {
      throw new Error('Recovery write failed. The invalid snapshot backup and previous source were preserved.', { cause: error })
    }
    this.ensureInitializationEvidence()
  }

  async recoverFromPreviousSnapshot(): Promise<void> {
    const current = this.storage.getItem(SNAPSHOT_KEY)
    const previous = this.storage.getItem(PREVIOUS_SNAPSHOT_KEY)
    if (!current || !previous) throw new Error('Recovery requires the invalid current snapshot and the preserved previous snapshot.')
    let currentValue: unknown
    let previousValue: unknown
    try {
      currentValue = JSON.parse(current)
      previousValue = JSON.parse(previous)
    } catch (error) {
      throw new Error('Recovery is blocked because the current or previous snapshot cannot be compared safely. Both sources were preserved.', { cause: error })
    }
    if (isSnapshot(currentValue)) throw new Error('Recovery is blocked because the current snapshot is valid; no restoration is needed.')
    const recovered = recoverableFromV2(currentValue, previousValue)
    if (!recovered) {
      throw new Error('Recovery is blocked: v2 does not provably contain all financial data in the invalid v3 snapshot. All snapshots were preserved.')
    }
    this.preserveAndRecover(current, PREVIOUS_SNAPSHOT_KEY, previous, recovered)
  }

  async recoverFromLegacySnapshot(): Promise<void> {
    const current = this.storage.getItem(SNAPSHOT_KEY)
    const legacy = this.storage.getItem(LEGACY_TRANSACTIONS_KEY)
    if (!current || !legacy) throw new Error('Recovery requires an invalid current snapshot and the preserved legacy source.')
    let currentValue: unknown
    let legacyValue: unknown
    let previousValue: unknown = null
    try {
      currentValue = JSON.parse(current)
      legacyValue = JSON.parse(legacy)
      const previous = this.storage.getItem(PREVIOUS_SNAPSHOT_KEY)
      if (previous !== null) previousValue = JSON.parse(previous)
    } catch (error) {
      throw new Error('Recovery is blocked because an existing snapshot cannot be compared safely. All sources were preserved.', { cause: error })
    }
    if (isSnapshot(currentValue)) throw new Error('Recovery is blocked because the current snapshot is valid; no restoration is needed.')
    const recovered = recoverableFromV1(currentValue, legacyValue, previousValue)
    if (!recovered) {
      throw new Error('Recovery is blocked: v1 does not provably contain all financial data in v2 and v3. All snapshots were preserved.')
    }
    this.preserveAndRecover(current, LEGACY_TRANSACTIONS_KEY, legacy, recovered)
  }
  async list(): Promise<TransactionRecord[]> {
    return this.read().transactions
  }

  async create(record: TransactionRecord): Promise<void> {
    if (!isTransactionRecord(record) || record.origin !== 'user') throw new TypeError('Lançamentos manuais devem usar o fluxo normal do razão.')
    const snapshot = this.read()
    if (snapshot.creditCards.some((card) => record.entry.kind === 'expense' && record.entry.accountId === card.id && record.entry.source?.kind !== 'card_statement_charge')) {
      throw new RangeError('Despesas de cartão devem ser registradas como compras no fluxo de cartões.')
    }
    if (record.entry.source?.kind === 'card_installment') throw new RangeError('Parcelas de cartão não podem ser criadas como despesas manuais.')
    if (snapshot.transactions.some((item) => item.id === record.id) || snapshot.ledgerMovements.some((item) => item.id === record.id)) {
      throw new RangeError('Já existe um movimento financeiro com este identificador.')
    }
    if (record.entry.source?.kind === 'recurring_occurrence') throw new RangeError('Recurring payable expenses must be created through occurrence settlement.')
    const transactions = [...snapshot.transactions, record]
    summarizeLedgerByStatus([...transactions.map((item) => item.entry), ...snapshot.ledgerMovements])
    this.write({ ...snapshot, transactions }, snapshot)
  }

  async update(record: TransactionRecord): Promise<void> {
    if (!isTransactionRecord(record) || record.origin !== 'user') throw new TypeError('Somente lançamentos manuais podem ser atualizados por esta operação.')
    const snapshot = this.read()
    const index = snapshot.transactions.findIndex((item) => item.id === record.id && item.origin === 'user')
    if (index < 0) throw new RangeError('O lançamento manual não existe no armazenamento financeiro local.')
    if (snapshot.transactions[index].entry.userId !== record.entry.userId) {
      throw new RangeError('A propriedade de um lançamento existente não pode ser alterada.')
    }
    if (snapshot.creditCards.some((card) => record.entry.kind === 'expense' && record.entry.accountId === card.id && record.entry.source?.kind !== 'card_statement_charge')) {
      throw new RangeError('Despesas de cartão devem ser registradas como compras no fluxo de cartões.')
    }
    if (record.entry.source?.kind === 'recurring_occurrence') throw new RangeError('Recurring payable expenses must be updated through occurrence operations.')
    const transactions = snapshot.transactions.slice()
    transactions[index] = record
    summarizeLedgerByStatus([...transactions.map((item) => item.entry), ...snapshot.ledgerMovements])
    this.write({ ...snapshot, transactions }, snapshot)
  }

  async listLedgerEntries(): Promise<LedgerEntry[]> {
    const snapshot = this.read()
    const entries = [...snapshot.transactions.map((record) => record.entry), ...snapshot.ledgerMovements]
    summarizeLedgerByStatus(entries)
    return entries
  }

  async listAuditLog(): Promise<RepositoryAuditEvent[]> {
    return this.read().auditLog ?? []
  }

  async listCreditCards(): Promise<CreditCard[]> {
    return this.read().creditCards
  }

  async createCreditCard(card: CreditCard): Promise<void> {
    validateCreditCard(card)
    const snapshot = this.read()
    if (snapshot.creditCards.some((item) => item.id === card.id)) throw new RangeError('Já existe um cartão com este identificador.')
    this.write({ ...snapshot, creditCards: [...snapshot.creditCards, card] }, snapshot)
  }

  async updateCreditCard(card: CreditCard): Promise<void> {
    validateCreditCard(card)
    const snapshot = this.read()
    const index = snapshot.creditCards.findIndex((item) => item.id === card.id)
    if (index < 0) throw new RangeError('O cartão não existe no armazenamento financeiro local.')
    const prior = snapshot.creditCards[index]
    if (snapshot.cardPurchases.some((purchase) => purchase.cardId === card.id) && prior.userId !== card.userId) {
      throw new RangeError('A propriedade de um cartão com compras registradas não pode ser alterada.')
    }
    if (snapshot.cardPurchases.some((purchase) => purchase.cardId === card.id) &&
      (prior.closingDay !== card.closingDay || prior.dueDay !== card.dueDay)) {
      throw new RangeError('O ciclo de um cartão com compras registradas não pode ser alterado retroativamente.')
    }
    const creditCards = snapshot.creditCards.slice()
    creditCards[index] = card
    this.write({ ...snapshot, creditCards }, snapshot)
  }

  async listCardPurchases(cardId?: string): Promise<CardPurchase[]> {
    const purchases = this.read().cardPurchases
    return cardId ? purchases.filter((purchase) => purchase.cardId === cardId) : purchases
  }

  async listCardStatements(cardId?: string): Promise<CardStatement[]> {
    const statements = this.read().cardStatements
    return cardId ? statements.filter((statement) => statement.cardId === cardId) : statements
  }

  async listCardPayments(statementId?: string): Promise<CardStatementPayment[]> {
    const payments = cardPayments(this.read())
    return statementId ? payments.filter((payment) => payment.statementId === statementId) : payments
  }

  async listReceivables(): Promise<Receivable[]> {
    return this.read().receivables
  }

  async listReceivableCollections(receivableId?: string): Promise<ReceivableCollectionEntry[]> {
    const collections = this.read().ledgerMovements.filter((entry): entry is ReceivableCollectionEntry =>
      entry.kind === 'receivable_collection',
    )
    return receivableId ? collections.filter((entry) => entry.receivableId === receivableId) : collections
  }

  async registerCardPurchase(purchase: CardPurchase, options: CardPurchaseRegistrationOptions): Promise<CardPurchaseBundle> {
    const snapshot = this.read()
    const linkedOccurrence = purchase.sourceOccurrenceId
      ? snapshot.recurringOccurrences.find((item) => item.id === purchase.sourceOccurrenceId)
      : undefined
    if (purchase.sourceOccurrenceId) {
      if (!linkedOccurrence) throw new RangeError('The recurring occurrence to settle does not exist.')
      if (linkedOccurrence.status === 'paid' || linkedOccurrence.status === 'cancelled' || linkedOccurrence.actualSource) {
        throw new RangeError('The recurring occurrence is already settled, cancelled, or linked to another source.')
      }
      const recurringExpense = snapshot.recurringExpenses.find((item) => item.id === linkedOccurrence.recurringExpenseId)
      if (purchase.status !== 'confirmed' || linkedOccurrence.amountCents === undefined || !linkedOccurrence.allocations ||
        purchase.amountCents !== linkedOccurrence.amountCents ||
        purchase.categoryId !== linkedOccurrence.categoryId ||
        JSON.stringify(purchase.allocations) !== JSON.stringify(linkedOccurrence.allocations) ||
        purchase.userId !== recurringExpense?.userId) {
        throw new RangeError('A recurring card purchase must be confirmed and match the occurrence amount, user, and responsibility split.')
      }
      if (snapshot.cardPurchases.some((item) => item.sourceOccurrenceId === linkedOccurrence.id && item.status !== 'cancelled')) {
        throw new RangeError('This occurrence already has an active card purchase.')
      }
    }
    const card = snapshot.creditCards.find((item) => item.id === purchase.cardId)
    if (!card) throw new RangeError('Purchase references a card that is not registered.')
    if (purchase.userId !== card.userId) throw new RangeError('Purchase and card must belong to the same user.')
    if (snapshot.cardPurchases.some((item) => item.id === purchase.id)) throw new RangeError('This card purchase is already registered.')
    if ([...snapshot.transactions, ...snapshot.ledgerMovements].some((item) => item.id === purchase.id)) {
      throw new RangeError('Purchase ID already exists as a ledger movement.')
    }

    const installments = createInstallmentSchedule(purchase, card)
    const existingInstallments = snapshot.transactions.flatMap((record) => {
      const installment = asInstallment(record)
      return installment?.cardId === card.id ? [installment] : []
    })
    const priorStatements = snapshot.cardStatements.filter((statement) => statement.cardId === card.id)
    const statements = buildCardStatements(card, [...existingInstallments, ...installments], options.asOf, priorStatements)
    const receivables = createPurchaseReceivables(purchase, options.receivableDueOn)
    const allIds = new Set([
      ...snapshot.transactions.map((item) => item.id),
      ...snapshot.ledgerMovements.map((item) => item.id),
    ])
    for (const installment of installments) {
      if (allIds.has(installment.id)) throw new RangeError('A card installment with this identifier already exists in the ledger.')
      allIds.add(installment.id)
    }
    const installmentRecords: TransactionRecord[] = installments.map((entry) => ({
      id: entry.id,
      origin: 'card',
      entry,
      paymentMethod: 'credit_card',
      accountLabel: card.name,
      createdAt: options.recordedAt,
    }))
    const existingStatementIds = new Set(snapshot.cardStatements.filter((statement) => statement.cardId !== card.id).map((statement) => statement.id))
    for (const statement of statements) {
      if (existingStatementIds.has(statement.id)) throw new RangeError('Statement ID conflicts with another card.')
      existingStatementIds.add(statement.id)
    }
    const existingReceivableIds = new Set(snapshot.receivables.map((item) => item.id))
    for (const receivable of receivables) {
      if (existingReceivableIds.has(receivable.id)) throw new RangeError('Receivable ID conflicts with an existing purchase.')
      existingReceivableIds.add(receivable.id)
    }

    const newSnapshot: FinancialSnapshot = {
      ...snapshot,
      transactions: [...snapshot.transactions, ...installmentRecords],
      cardPurchases: [...snapshot.cardPurchases, purchase],
      cardStatements: [...snapshot.cardStatements.filter((statement) => statement.cardId !== card.id), ...statements],
      receivables: [...snapshot.receivables, ...receivables],
      recurringOccurrences: linkedOccurrence
        ? snapshot.recurringOccurrences.map((item) => item.id === linkedOccurrence.id ? {
            ...item,
            statusBeforeSettlement: item.status as 'forecast' | 'confirmed',
            status: 'paid' as const,
            actualSource: { kind: 'card_purchase' as const, id: purchase.id },
          } : item)
        : snapshot.recurringOccurrences,
    }
    summarizeLedgerByStatus([...newSnapshot.transactions.map((record) => record.entry), ...newSnapshot.ledgerMovements])
    this.write(newSnapshot, snapshot)
    return { purchase, installments, statements, receivables }
  }

  async updateCardPurchase(
    purchase: CardPurchase,
    options: Pick<CardPurchaseRegistrationOptions, 'asOf'>,
  ): Promise<CardPurchaseBundle> {
    const snapshot = this.read()
    const index = snapshot.cardPurchases.findIndex((item) => item.id === purchase.id)
    if (index < 0) throw new RangeError('Purchase does not exist.')
    const prior = snapshot.cardPurchases[index]
    if (prior.status === 'cancelled') throw new RangeError('A cancelled purchase cannot be edited.')
    if (purchase.userId !== prior.userId || purchase.cardId !== prior.cardId || purchase.currency !== prior.currency ||
      purchase.purchasedOn !== prior.purchasedOn || purchase.amountCents !== prior.amountCents ||
      purchase.installmentCount !== prior.installmentCount || purchase.sourceOccurrenceId !== prior.sourceOccurrenceId ||
      JSON.stringify(purchase.allocations) !== JSON.stringify(prior.allocations)) {
      throw new RangeError('Purchase amount, date, card, installment count, and responsibility allocations are immutable after registration.')
    }
    if (prior.status === 'confirmed' && purchase.status !== 'confirmed') {
      throw new RangeError('A confirmed purchase cannot return to forecast or be cancelled through update.')
    }
    if (!['forecast', 'confirmed'].includes(purchase.status)) throw new RangeError('Use cancelCardPurchase to cancel a purchase.')
    const card = snapshot.creditCards.find((item) => item.id === prior.cardId)!
    const installments = createInstallmentSchedule(purchase, card)
    const existingRecords = snapshot.transactions.filter((record) => record.origin === 'card' &&
      (record.entry as CardInstallment).purchaseId !== purchase.id)
    const updatedRecords = installments.map((entry): TransactionRecord => ({
      id: entry.id, origin: 'card', entry, paymentMethod: 'credit_card', accountLabel: card.name,
      createdAt: snapshot.transactions.find((record) => record.id === entry.id)?.createdAt ?? new Date().toISOString(),
    }))
    const transactions = [...existingRecords, ...updatedRecords]
    const priorStatements = snapshot.cardStatements.filter((item) => item.cardId === card.id)
    const allInstallments = transactions.flatMap((record) => {
      const installment = asInstallment(record)
      return installment?.cardId === card.id ? [installment] : []
    })
    const statements = buildCardStatements(card, allInstallments, options.asOf, priorStatements)
    const receivables = snapshot.receivables.map((item) =>
      item.sourcePurchaseId === purchase.id && item.status !== 'paid' && item.status !== 'cancelled'
        ? { ...item, status: purchase.status }
        : item,
    )
    const auditLog = this.appendAudit(snapshot, {
      entityType: 'card_purchase', entityId: purchase.id, action: 'updated',
      occurredAt: options.asOf, fromStatus: prior.status, toStatus: purchase.status,
    })
    const next: FinancialSnapshot = {
      ...snapshot, transactions, cardPurchases: snapshot.cardPurchases.map((item, itemIndex) => itemIndex === index ? purchase : item),
      cardStatements: [...snapshot.cardStatements.filter((item) => item.cardId !== card.id), ...statements],
      receivables, auditLog,
    }
    this.write(next, snapshot)
    return { purchase, installments, statements, receivables: receivables.filter((item) => item.sourcePurchaseId === purchase.id) }
  }

  async cancelCardPurchase(purchaseId: string, asOf: string): Promise<void> {
    const snapshot = this.read()
    const purchase = snapshot.cardPurchases.find((item) => item.id === purchaseId)
    if (!purchase) throw new RangeError('Purchase does not exist.')
    if (purchase.status === 'cancelled') throw new RangeError('Purchase is already cancelled.')
    if (!isDate(asOf)) throw new RangeError('Cancellation date must use a valid YYYY-MM-DD date.')
    const purchaseInstallments = snapshot.transactions.flatMap((record) => {
      const installment = asInstallment(record)
      return installment?.purchaseId === purchaseId ? [installment] : []
    })
    const installmentIds = new Set(purchaseInstallments.map((item) => item.id))
    const relatedStatements = snapshot.cardStatements.filter((statement) =>
      statement.installmentIds.some((id) => installmentIds.has(id)),
    )
    const statementIds = new Set(relatedStatements.map((statement) => statement.id))
    if (cardPayments(snapshot).some((payment) => statementIds.has(payment.statementId) && payment.status !== 'cancelled')) {
      throw new RangeError('A purchase cannot be cancelled while its statement has an active payment. Cancel or resolve the payment first.')
    }
    if (purchase.sourceOccurrenceId) {
      const linkedReceivableIds = new Set(snapshot.receivables.filter((item) => item.sourcePurchaseId === purchaseId).map((item) => item.id))
      if (snapshot.ledgerMovements.some((item) => item.kind === 'receivable_collection' &&
        linkedReceivableIds.has(item.receivableId) && item.status === 'paid')) {
        throw new RangeError('A recurring card purchase with received third-party reimbursements cannot be cancelled until receivable adjustments are supported.')
      }
    }
    const cancelledPurchase = { ...purchase, status: 'cancelled' as const }
    const card = snapshot.creditCards.find((item) => item.id === purchase.cardId)!
    const cancelledInstallments = createInstallmentSchedule(cancelledPurchase, card)
    const transactions = snapshot.transactions.map((record) => {
      const replacement = cancelledInstallments.find((item) => item.id === record.id)
      return replacement ? { ...record, entry: replacement } : record
    })
    const allInstallments = transactions.flatMap((record) => {
      const installment = asInstallment(record)
      return installment?.cardId === card.id ? [installment] : []
    })
    const statements = buildCardStatements(
      card, allInstallments, asOf, snapshot.cardStatements.filter((statement) => statement.cardId === card.id),
    )
    const receivables = snapshot.receivables.map((item) =>
      item.sourcePurchaseId === purchaseId ? { ...item, status: 'cancelled' as const } : item,
    )
    const receivableIds = new Set(receivables.filter((item) => item.sourcePurchaseId === purchaseId).map((item) => item.id))
    const ledgerMovements = snapshot.ledgerMovements.map((movement) =>
      movement.kind === 'receivable_collection' && receivableIds.has(movement.receivableId) &&
        (movement.status === 'forecast' || movement.status === 'confirmed')
        ? { ...movement, status: 'cancelled' as const }
        : movement,
    )
    const linkedOccurrence = purchase.sourceOccurrenceId
      ? snapshot.recurringOccurrences.find((item) => item.id === purchase.sourceOccurrenceId)
      : undefined
    if (purchase.sourceOccurrenceId && (!linkedOccurrence || linkedOccurrence.actualSource?.id !== purchaseId)) {
      throw new RangeError('The linked recurring obligation is missing or points to another purchase.')
    }
    const recurringOccurrences = linkedOccurrence
      ? snapshot.recurringOccurrences.map((item) => item.id === linkedOccurrence.id ? {
          ...item,
          status: linkedOccurrence.statusBeforeSettlement ?? 'confirmed',
          actualSource: undefined,
          statusBeforeSettlement: undefined,
        } : item)
      : snapshot.recurringOccurrences
    let auditLog = this.appendAudit(snapshot, {
      entityType: 'card_purchase', entityId: purchaseId, action: 'cancelled',
      occurredAt: asOf, fromStatus: purchase.status, toStatus: 'cancelled',
    })
    for (const installment of purchaseInstallments) {
      const nextEvent = this.appendAudit({ ...snapshot, auditLog }, {
        entityType: 'card_installment', entityId: installment.id, action: 'cancelled',
        occurredAt: asOf, fromStatus: installment.status, toStatus: 'cancelled',
      })
      auditLog = nextEvent
    }
    if (linkedOccurrence) {
      auditLog = this.appendAudit({ ...snapshot, auditLog }, {
        entityType: 'recurring_occurrence', entityId: linkedOccurrence.id, action: 'reopened',
        occurredAt: asOf, fromStatus: 'paid', toStatus: linkedOccurrence.statusBeforeSettlement ?? 'confirmed',
      })
    }
    const next: FinancialSnapshot = {
      ...snapshot, transactions, ledgerMovements,
      cardPurchases: snapshot.cardPurchases.map((item) => item.id === purchaseId ? cancelledPurchase : item),
      cardStatements: [...snapshot.cardStatements.filter((item) => item.cardId !== card.id), ...statements],
      receivables, auditLog, recurringOccurrences,
    }
    this.write(next, snapshot)
  }

  async recordCardStatementPayment(payment: CardStatementPayment): Promise<void> {
    if (payment.kind !== 'transfer' || payment.purpose !== 'card_statement_payment') {
      throw new TypeError('A card statement payment must be recorded as a transfer.')
    }
    const snapshot = this.read()
    if (!payment.id.trim() || !payment.userId.trim() || !payment.fromAccountId.trim() || !payment.description.trim()) {
      throw new TypeError('Card payment ID, user, source account, and description are required.')
    }
    positiveCents(payment.amountCents)
    const date = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(payment.occurredOn)
    if (!date) throw new RangeError('Card payment date must use YYYY-MM-DD format.')
    const [year, month, day] = date.slice(1).map(Number)
    const parsedDate = new Date(Date.UTC(year, month - 1, day))
    if (parsedDate.getUTCFullYear() !== year || parsedDate.getUTCMonth() !== month - 1 || parsedDate.getUTCDate() !== day) {
      throw new RangeError('Card payment date must be a valid calendar date.')
    }
    if (snapshot.ledgerMovements.some((item) => item.id === payment.id) || snapshot.transactions.some((item) => item.id === payment.id)) {
      throw new RangeError('This financial movement ID already exists.')
    }
    const statement = snapshot.cardStatements.find((item) => item.id === payment.statementId)
    if (!statement || statement.cardId !== payment.cardId) throw new RangeError('Payment must reference an existing statement for the same card.')
    const card = snapshot.creditCards.find((item) => item.id === payment.cardId)
    if (!card || card.userId !== payment.userId) throw new RangeError('Payment and statement card must belong to the same user.')
    const installments = snapshot.transactions.flatMap((record) => {
      const installment = asInstallment(record)
      return installment?.cardId === card.id ? [installment] : []
    })
    const payments = [...cardPayments(snapshot), payment]
    const additionalExpenses = snapshot.transactions.flatMap((record) => {
      const entry = record.entry
      return record.origin === 'user' && entry.kind === 'expense' && entry.accountId === card.id ? [entry] : []
    })
    calculateCardStatementBalance(statement, installments, payments, additionalExpenses)
    summarizeLedgerByStatus([...snapshot.transactions.map((record) => record.entry), ...snapshot.ledgerMovements, payment])
    this.write({ ...snapshot, ledgerMovements: [...snapshot.ledgerMovements, payment] }, snapshot)
  }

  async updateCardStatementPayment(payment: CardStatementPayment): Promise<void> {
    if (payment.kind !== 'transfer' || payment.purpose !== 'card_statement_payment') {
      throw new TypeError('A card statement payment must remain a transfer.')
    }
    const snapshot = this.read()
    const index = snapshot.ledgerMovements.findIndex((item) => item.id === payment.id && item.kind === 'transfer' && item.purpose === 'card_statement_payment')
    if (index < 0) throw new RangeError('Card statement payment does not exist.')
    const prior = snapshot.ledgerMovements[index] as CardStatementPayment
    if (payment.cardId !== prior.cardId || payment.statementId !== prior.statementId ||
      payment.userId !== prior.userId || payment.amountCents !== prior.amountCents ||
      payment.fromAccountId !== prior.fromAccountId || payment.occurredOn !== prior.occurredOn) {
      throw new RangeError('Only payment status and description may change; amount and statement references are immutable.')
    }
    const movements = snapshot.ledgerMovements.slice()
    movements[index] = payment
    const statement = snapshot.cardStatements.find((item) => item.id === payment.statementId)!
    const cardInstallments = snapshot.transactions.flatMap((record) => {
      const installment = asInstallment(record)
      return installment?.cardId === payment.cardId ? [installment] : []
    })
    const expenses = snapshot.transactions.flatMap((record) =>
      record.origin === 'user' && record.entry.kind === 'expense' && record.entry.accountId === payment.cardId ? [record.entry] : [],
    )
    calculateCardStatementBalance(statement, cardInstallments, cardPayments({ ...snapshot, ledgerMovements: movements }), expenses)
    const auditLog = this.appendAudit(snapshot, {
      entityType: 'card_payment', entityId: payment.id, action: 'status_changed',
      occurredAt: payment.occurredOn, fromStatus: prior.status, toStatus: payment.status,
    })
    this.write({ ...snapshot, ledgerMovements: movements, auditLog }, snapshot)
  }

  async recordReceivableCollection(collection: ReceivableCollectionEntry): Promise<void> {
    const snapshot = this.read()
    if (collection.kind !== 'receivable_collection' || !isText(collection.id) || !isText(collection.userId) ||
      !isText(collection.description) || !isText(collection.accountId) || !isDate(collection.occurredOn) ||
      !['forecast', 'confirmed', 'paid', 'cancelled'].includes(collection.status) || collection.currency !== 'BRL') {
      throw new TypeError('Receivable collection is missing required fields or has an invalid state.')
    }
    positiveCents(collection.amountCents)
    if (snapshot.transactions.some((item) => item.id === collection.id) ||
      snapshot.ledgerMovements.some((item) => item.id === collection.id)) {
      throw new RangeError('This financial movement ID already exists.')
    }
    const index = snapshot.receivables.findIndex((item) => item.id === collection.receivableId)
    if (index < 0) throw new RangeError('Receivable does not exist.')
    const prior = snapshot.receivables[index]
    if (prior.userId !== collection.userId || prior.status === 'cancelled' || prior.status === 'paid') {
      throw new RangeError('Collection and receivable must belong to the same user and the receivable must remain open.')
    }
    const source = prior.sourcePurchaseId
      ? snapshot.cardPurchases.find((item) => item.id === prior.sourcePurchaseId)
      : snapshot.transactions.find((item) => item.id === prior.sourceEntryId && item.entry.kind === 'expense')?.entry as ExpenseEntry | undefined
    if (!source) throw new RangeError('Receivable source does not exist.')
    const siblings = snapshot.receivables.filter((item) =>
      item.sourcePurchaseId === prior.sourcePurchaseId && item.sourceEntryId === prior.sourceEntryId,
    )
    const oldCollections = snapshot.ledgerMovements.filter((item): item is ReceivableCollectionEntry =>
      item.kind === 'receivable_collection' && item.receivableId === prior.id,
    )
    const collections = [...oldCollections, collection]
    const paidTotal = sumCents(collections.filter((item) => item.status === 'paid').map((item) => item.amountCents))
    const nextReceivable: Receivable = {
      ...prior,
      status: paidTotal >= prior.amountCents ? 'paid' : collection.status === 'paid' && prior.status === 'forecast' ? 'confirmed' : prior.status,
    }
    calculateReceivableBalance(nextReceivable, source, siblings.map((item) => item.id === prior.id ? nextReceivable : item), collections)
    const auditLog = this.appendAudit(snapshot, {
      entityType: 'receivable', entityId: prior.id, action: 'collection_recorded',
      occurredAt: collection.occurredOn, fromStatus: prior.status, toStatus: nextReceivable.status,
    })
    this.write({
      ...snapshot,
      receivables: snapshot.receivables.map((item, itemIndex) => itemIndex === index ? nextReceivable : item),
      ledgerMovements: [...snapshot.ledgerMovements, collection],
      auditLog,
    }, snapshot)
  }

  async updateReceivableCollection(collection: ReceivableCollectionEntry): Promise<void> {
    const snapshot = this.read()
    if (collection.kind !== 'receivable_collection' || !isDate(collection.occurredOn) ||
      !['forecast', 'confirmed', 'paid', 'cancelled'].includes(collection.status)) {
      throw new TypeError('Receivable collection kind, date, or status is invalid.')
    }
    const index = snapshot.ledgerMovements.findIndex((item) => item.id === collection.id && item.kind === 'receivable_collection')
    if (index < 0) throw new RangeError('Receivable collection does not exist.')
    const priorCollection = snapshot.ledgerMovements[index] as ReceivableCollectionEntry
    if (collection.receivableId !== priorCollection.receivableId || collection.userId !== priorCollection.userId ||
      collection.amountCents !== priorCollection.amountCents || collection.accountId !== priorCollection.accountId ||
      collection.occurredOn !== priorCollection.occurredOn) {
      throw new RangeError('Only collection status and description may change; amount, date, account, and receivable are immutable.')
    }
    const receivableIndex = snapshot.receivables.findIndex((item) => item.id === collection.receivableId)
    if (receivableIndex < 0) throw new RangeError('Receivable does not exist.')
    const priorReceivable = snapshot.receivables[receivableIndex]
    if (priorReceivable.status === 'cancelled') throw new RangeError('Collections cannot be changed after the receivable is cancelled.')
    const movements = snapshot.ledgerMovements.slice()
    movements[index] = collection
    const collections = movements.filter((item): item is ReceivableCollectionEntry =>
      item.kind === 'receivable_collection' && item.receivableId === priorReceivable.id,
    )
    const paidTotal = sumCents(collections.filter((item) => item.status === 'paid').map((item) => item.amountCents))
    const nextReceivable: Receivable = {
      ...priorReceivable,
      status: paidTotal === priorReceivable.amountCents
        ? 'paid'
        : paidTotal > 0 && priorReceivable.status === 'forecast' ? 'confirmed'
          : priorReceivable.status === 'paid' ? 'confirmed' : priorReceivable.status,
    }
    const source = nextReceivable.sourcePurchaseId
      ? snapshot.cardPurchases.find((item) => item.id === nextReceivable.sourcePurchaseId)
      : snapshot.transactions.find((item) => item.id === nextReceivable.sourceEntryId && item.entry.kind === 'expense')?.entry as ExpenseEntry | undefined
    if (!source) throw new RangeError('Receivable source does not exist.')
    const siblings = snapshot.receivables.filter((item) =>
      item.sourcePurchaseId === nextReceivable.sourcePurchaseId && item.sourceEntryId === nextReceivable.sourceEntryId,
    ).map((item) => item.id === nextReceivable.id ? nextReceivable : item)
    calculateReceivableBalance(nextReceivable, source, siblings, collections)
    const auditLog = this.appendAudit(snapshot, {
      entityType: 'receivable', entityId: collection.id, action: 'status_changed',
      occurredAt: collection.occurredOn, fromStatus: priorCollection.status, toStatus: collection.status,
    })
    this.write({
      ...snapshot,
      receivables: snapshot.receivables.map((item, itemIndex) => itemIndex === receivableIndex ? nextReceivable : item),
      ledgerMovements: movements,
      auditLog,
    }, snapshot)
  }

  async listPayablePayments(occurrenceId?: string): Promise<PayablePaymentEntry[]> {
    const payments = this.read().ledgerMovements.filter((entry): entry is PayablePaymentEntry =>
      entry.kind === 'transfer' && entry.purpose === 'payable_settlement',
    )
    return occurrenceId ? payments.filter((item) => item.occurrenceId === occurrenceId) : payments
  }

  async recordRecurringOccurrencePayment(occurrenceId: string, payment: PayablePaymentEntry): Promise<void> {
    if (payment.kind !== 'transfer' || payment.purpose !== 'payable_settlement' || payment.occurrenceId !== occurrenceId ||
      !['cash', 'pix', 'transfer'].includes(payment.paymentMethod) || payment.status !== 'paid' ||
      !isText(payment.id) || !isText(payment.userId) || !isText(payment.description) || !isDate(payment.occurredOn) ||
      payment.currency !== 'BRL' || (payment.accountLabel !== undefined && !isText(payment.accountLabel))) {
      throw new TypeError('A payable settlement requires a valid paid cash, PIX, or transfer movement.')
    }
    positiveCents(payment.amountCents)
    const snapshot = this.read()
    const duplicate = snapshot.ledgerMovements.find((item) => item.id === payment.id)
    if (duplicate) {
      if (duplicate.kind === 'transfer' && duplicate.purpose === 'payable_settlement' &&
        duplicate.occurrenceId === payment.occurrenceId && duplicate.userId === payment.userId &&
        duplicate.paymentMethod === payment.paymentMethod && duplicate.description === payment.description &&
        duplicate.amountCents === payment.amountCents && duplicate.currency === payment.currency &&
        duplicate.status === payment.status && duplicate.occurredOn === payment.occurredOn &&
        duplicate.accountLabel === payment.accountLabel) return
      throw new RangeError('This financial movement ID already exists with different data.')
    }
    if (snapshot.transactions.some((item) => item.id === payment.id)) throw new RangeError('This financial movement ID already exists.')
    const occurrence = snapshot.recurringOccurrences.find((item) => item.id === occurrenceId)
    if (!occurrence) throw new RangeError('Recurring occurrence does not exist.')
    if (occurrence.status === 'cancelled' || occurrence.status === 'paid' || occurrence.actualSource?.kind === 'card_purchase') {
      throw new RangeError('This occurrence is already cancelled, paid, or settled by card.')
    }
    if (occurrence.amountCents === undefined || !occurrence.allocations) {
      throw new RangeError('Set the variable occurrence amount and responsibility split before paying it.')
    }
    const recurringExpense = snapshot.recurringExpenses.find((item) => item.id === occurrence.recurringExpenseId)
    if (!recurringExpense || recurringExpense.userId !== payment.userId) throw new RangeError('Payment and recurring occurrence must belong to the same user.')
    const expenseId = `payable-expense:${occurrence.id}`
    const existingRecord = snapshot.transactions.find((item) => item.id === expenseId)
    if (existingRecord && (existingRecord.origin !== 'user' || existingRecord.entry.kind !== 'expense' ||
      existingRecord.entry.source?.kind !== 'recurring_occurrence' || existingRecord.entry.source.id !== occurrence.id)) {
      throw new RangeError('The canonical payable expense ID is already used by an unrelated record.')
    }
    if (occurrence.actualSource && (occurrence.actualSource.kind !== 'ledger_entry' || occurrence.actualSource.id !== expenseId)) {
      throw new RangeError('The occurrence already has a different financial source.')
    }
    const priorPayments = snapshot.ledgerMovements.filter((item): item is PayablePaymentEntry =>
      item.kind === 'transfer' && item.purpose === 'payable_settlement' && item.occurrenceId === occurrenceId,
    )
    const nextPaid = sumCents([...priorPayments.map((item) => item.amountCents), payment.amountCents])
    if (nextPaid > occurrence.amountCents) throw new RangeError('Payments cannot exceed the occurrence amount.')
    const nextStatus: 'paid' | 'confirmed' = nextPaid === occurrence.amountCents ? 'paid' : 'confirmed'
    const expense = createExpenseEntry({
      id: expenseId, userId: payment.userId, description: occurrence.description,
      amountCents: occurrence.amountCents, currency: 'BRL', status: nextStatus,
      occurredOn: occurrence.dueOn, dueOn: occurrence.dueOn, categoryId: occurrence.categoryId,
      source: { kind: 'recurring_occurrence', id: occurrence.id },
      allocations: occurrence.allocations,
    })
    const newTransactionRecord: TransactionRecord = {
      id: expense.id, origin: 'user', entry: expense, paymentMethod: payment.paymentMethod,
      ...(payment.accountLabel ? { accountLabel: payment.accountLabel } : {}),
      createdAt: `${payment.occurredOn}T12:00:00.000Z`,
    }
    const receivables = existingRecord
      ? snapshot.receivables
      : [...snapshot.receivables, ...createExpenseReceivables(expense, occurrence.dueOn)]
    const receivableIds = new Set(receivables.map((item) => item.id))
    if (receivables.length !== receivableIds.size) throw new RangeError('A receivable for this occurrence already exists.')
    const transactions = existingRecord
      ? snapshot.transactions.map((item) => item.id === expense.id ? { ...item, entry: expense } : item)
      : [...snapshot.transactions, newTransactionRecord]
    const recurringOccurrences = snapshot.recurringOccurrences.map((item) => item.id === occurrence.id
      ? { ...item, status: nextStatus, actualSource: { kind: 'ledger_entry' as const, id: expense.id } }
      : item)
    const auditLog = this.appendAudit(snapshot, {
      entityType: 'recurring_occurrence', entityId: occurrence.id, action: 'settled',
      occurredAt: payment.occurredOn, fromStatus: occurrence.status, toStatus: nextStatus,
    })
    calculatePayableBalance(expense, occurrence.id, [...priorPayments, payment])
    this.write({
      ...snapshot, transactions, ledgerMovements: [...snapshot.ledgerMovements, payment],
      receivables, recurringOccurrences, auditLog,
    }, snapshot)
  }

  async reverseRecurringOccurrenceExpense(
    occurrenceId: string,
    reversalId: string,
    amountCents: number,
    occurredOn: string,
  ): Promise<ExpenseReversalEntry> {
    if (!isDate(occurredOn)) throw new RangeError('Reversal date must be a valid YYYY-MM-DD date.')
    const snapshot = this.read()
    const occurrence = snapshot.recurringOccurrences.find((item) => item.id === occurrenceId)
    if (!occurrence || occurrence.actualSource?.kind !== 'ledger_entry') throw new RangeError('The occurrence has no cash-settled canonical expense to reverse.')
    const originalRecord = snapshot.transactions.find((item) => item.id === occurrence.actualSource!.id)
    if (!originalRecord || originalRecord.entry.kind !== 'expense') throw new RangeError('The canonical expense does not exist.')
    const priorReversalRecord = snapshot.transactions.find((item) => item.id === reversalId)
    if (priorReversalRecord) {
      const priorReversal = priorReversalRecord.entry
      if (priorReversal.kind === 'expense_reversal' && priorReversal.reversesEntryId === originalRecord.id &&
        priorReversal.amountCents === amountCents && priorReversal.occurredOn === occurredOn) return priorReversal
      throw new RangeError('Reversal ID already exists with different financial data.')
    }
    if (snapshot.receivables.some((item) => item.sourceEntryId === originalRecord.id)) {
      throw new RangeError('Expense reversals with third-party receivables require the receivable adjustment flow, which is not available yet.')
    }
    const paidForOccurrence = sumCents(snapshot.ledgerMovements.filter((item): item is PayablePaymentEntry =>
      item.kind === 'transfer' && item.purpose === 'payable_settlement' && item.occurrenceId === occurrenceId && item.status === 'paid',
    ).map((item) => item.amountCents))
    const alreadyReversed = sumCents(snapshot.transactions.flatMap((item) =>
      item.entry.kind === 'expense_reversal' && item.entry.reversesEntryId === originalRecord.id ? [item.entry.amountCents] : [],
    ))
    if (amountCents > paidForOccurrence - alreadyReversed) {
      throw new RangeError('Reversals cannot exceed the amount actually paid; cash refund accounting is not available yet.')
    }
    const ledger = [...snapshot.transactions.map((item) => item.entry), ...snapshot.ledgerMovements]
    const reversal = createExpenseReversal(originalRecord.entry, positiveCents(amountCents), reversalId, occurredOn, ledger)
    if ([...snapshot.transactions, ...snapshot.ledgerMovements].some((item) => item.id === reversal.id)) {
      throw new RangeError('Reversal ID already exists in the financial ledger.')
    }
    const record: TransactionRecord = {
      id: reversal.id, origin: 'user', entry: reversal, paymentMethod: 'refund',
      createdAt: `${occurredOn}T12:00:00.000Z`,
    }
    const auditLog = this.appendAudit(snapshot, {
      entityType: 'recurring_occurrence', entityId: occurrence.id, action: 'reversed',
      occurredAt: occurredOn, fromStatus: originalRecord.entry.status, toStatus: reversal.status,
    })
    this.write({ ...snapshot, transactions: [...snapshot.transactions, record], auditLog }, snapshot)
    return reversal
  }

  async registerRecurringOccurrenceCardPurchase(
    occurrenceId: string,
    purchase: CardPurchase,
    options: CardPurchaseRegistrationOptions,
  ): Promise<CardPurchaseBundle> {
    const snapshot = this.read()
    const occurrence = snapshot.recurringOccurrences.find((item) => item.id === occurrenceId)
    if (!occurrence) throw new RangeError('Recurring occurrence does not exist.')
    const linkedPurchase = snapshot.cardPurchases.find((item) => item.id === purchase.id)
    if (linkedPurchase && occurrence.actualSource?.kind === 'card_purchase' && occurrence.actualSource.id === purchase.id &&
      linkedPurchase.sourceOccurrenceId === occurrenceId) {
      if (linkedPurchase.userId !== purchase.userId || linkedPurchase.cardId !== purchase.cardId ||
        linkedPurchase.purchasedOn !== purchase.purchasedOn || linkedPurchase.amountCents !== purchase.amountCents ||
        linkedPurchase.installmentCount !== purchase.installmentCount || linkedPurchase.description !== purchase.description ||
        linkedPurchase.categoryId !== purchase.categoryId || linkedPurchase.status !== purchase.status ||
        JSON.stringify(linkedPurchase.allocations) !== JSON.stringify(purchase.allocations) ||
        JSON.stringify(linkedPurchase.personLabels ?? {}) !== JSON.stringify(purchase.personLabels ?? {})) {
        throw new RangeError('Purchase ID is already linked to this occurrence with different data.')
      }
      const card = snapshot.creditCards.find((item) => item.id === linkedPurchase.cardId)!
      const installments = snapshot.transactions.flatMap((item) => {
        const installment = asInstallment(item)
        return installment?.purchaseId === linkedPurchase.id ? [installment] : []
      })
      const statements = snapshot.cardStatements.filter((item) => item.cardId === card.id &&
        installments.some((installment) => item.installmentIds.includes(installment.id)))
      return { purchase: linkedPurchase, installments, statements, receivables: snapshot.receivables.filter((item) => item.sourcePurchaseId === linkedPurchase.id) }
    }
    if (purchase.sourceOccurrenceId && purchase.sourceOccurrenceId !== occurrenceId) throw new RangeError('Purchase references a different recurring occurrence.')
    return this.registerCardPurchase({ ...purchase, sourceOccurrenceId: occurrenceId }, {
      ...options, receivableDueOn: options.receivableDueOn ?? occurrence.dueOn,
    })
  }

  async listRecurringExpenses(): Promise<RecurringExpense[]> {
    return this.read().recurringExpenses
  }

  async listRecurringOccurrences(recurringExpenseId?: string): Promise<RecurringOccurrence[]> {
    const occurrences = this.read().recurringOccurrences
    return recurringExpenseId ? occurrences.filter((item) => item.recurringExpenseId === recurringExpenseId) : occurrences
  }

  async createRecurringExpense(expense: RecurringExpense): Promise<void> {
    validateRecurringExpense(expense)
    const snapshot = this.read()
    if (snapshot.recurringExpenses.some((item) => item.id === expense.id)) throw new RangeError('A recurring expense with this ID already exists.')
    this.write({ ...snapshot, recurringExpenses: [...snapshot.recurringExpenses, expense] }, snapshot)
  }

  async updateRecurringExpense(expense: RecurringExpense): Promise<void> {
    validateRecurringExpense(expense)
    const snapshot = this.read()
    const index = snapshot.recurringExpenses.findIndex((item) => item.id === expense.id)
    if (index < 0) throw new RangeError('Recurring expense does not exist.')
    const prior = snapshot.recurringExpenses[index]
    if (prior.userId !== expense.userId) throw new RangeError('Recurring expense ownership is immutable.')
    if (prior.active !== expense.active) throw new RangeError('Use the recurrence cancellation operation to change its active state.')
    const hasOccurrences = snapshot.recurringOccurrences.some((item) => item.recurringExpenseId === expense.id)
    if (hasOccurrences && (prior.nextDueOn !== expense.nextDueOn || prior.amountMode !== expense.amountMode ||
      prior.expectedAmountCents !== expense.expectedAmountCents || prior.frequency !== expense.frequency ||
      JSON.stringify(prior.responsibilityShares) !== JSON.stringify(expense.responsibilityShares) ||
      JSON.stringify(prior.changes ?? []) !== JSON.stringify(expense.changes ?? []))) {
      throw new RangeError('Financial recurrence terms with generated history must be changed through the effective-date operation.')
    }
    const recurringExpenses = snapshot.recurringExpenses.slice()
    recurringExpenses[index] = expense
    this.write({ ...snapshot, recurringExpenses }, snapshot)
  }

  async cancelRecurringExpense(id: string, asOf: string): Promise<void> {
    if (!isDate(asOf)) throw new RangeError('Cancellation date must be a valid YYYY-MM-DD date.')
    let snapshot = this.read()
    const expense = snapshot.recurringExpenses.find((item) => item.id === id)
    if (!expense) throw new RangeError('Recurring expense does not exist.')
    const futureIds = snapshot.recurringOccurrences.filter((item) =>
      item.recurringExpenseId === id && item.dueOn >= asOf && item.status !== 'paid' && item.status !== 'cancelled',
    ).map((item) => item.id)
    for (const occurrenceId of futureIds) {
      const occurrence = snapshot.recurringOccurrences.find((item) => item.id === occurrenceId)!
      if (occurrence.actualSource?.kind === 'ledger_entry' && snapshot.ledgerMovements.some((item) =>
        item.kind === 'transfer' && item.purpose === 'payable_settlement' && item.occurrenceId === occurrenceId && item.status === 'paid')) {
        throw new RangeError('The recurrence has a partially or fully paid future occurrence and cannot be cancelled as a whole.')
      }
      if (occurrence.actualSource?.kind === 'card_purchase') {
        const purchase = snapshot.cardPurchases.find((item) => item.id === occurrence.actualSource?.id)
        const installmentIds = new Set(snapshot.transactions.flatMap((record) => {
          const installment = asInstallment(record)
          return installment && installment.purchaseId === purchase?.id ? [installment.id] : []
        }))
        const statementIds = new Set(snapshot.cardStatements.filter((item) => item.installmentIds.some((lineId) => installmentIds.has(lineId))).map((item) => item.id))
        const receivableIds = new Set(snapshot.receivables.filter((item) => item.sourcePurchaseId === purchase?.id).map((item) => item.id))
        if (cardPayments(snapshot).some((payment) => statementIds.has(payment.statementId) && payment.status !== 'cancelled') ||
          snapshot.ledgerMovements.some((item) => item.kind === 'receivable_collection' && receivableIds.has(item.receivableId) && item.status === 'paid')) {
          throw new RangeError('A future occurrence has a linked card purchase with active payments or received reimbursements.')
        }
      }
    }
    for (const occurrenceId of futureIds) await this.cancelRecurringOccurrence(occurrenceId, asOf)
    snapshot = this.read()
    const recurringExpenses = snapshot.recurringExpenses.map((item) => item.id === id ? { ...item, active: false } : item)
    this.write({ ...snapshot, recurringExpenses }, snapshot)
  }

  async generateOccurrences(expenseId: string, throughOn: string): Promise<RecurringOccurrence[]> {
    const snapshot = this.read()
    const expense = snapshot.recurringExpenses.find((item) => item.id === expenseId)
    if (!expense) throw new RangeError('Recurring expense does not exist.')
    const generated = generateRecurringOccurrences(expense, throughOn, snapshot.recurringOccurrences)
    if (generated.length > 0) {
      this.write({ ...snapshot, recurringOccurrences: [...snapshot.recurringOccurrences, ...generated] }, snapshot)
    }
    return [...snapshot.recurringOccurrences.filter((item) => item.recurringExpenseId === expenseId), ...generated]
  }

  async updateRecurringOccurrence(occurrence: RecurringOccurrence, asOf: string): Promise<void> {
    if (!isDate(asOf)) throw new RangeError('Edit date must be a valid YYYY-MM-DD date.')
    const snapshot = this.read()
    const index = snapshot.recurringOccurrences.findIndex((item) => item.id === occurrence.id)
    if (index < 0) throw new RangeError('Recurring occurrence does not exist.')
    const prior = snapshot.recurringOccurrences[index]
    if (prior.status === 'paid' || prior.status === 'cancelled') throw new RangeError('Paid or cancelled occurrences cannot be edited.')
    if (prior.actualSource || occurrence.actualSource) throw new RangeError('An occurrence with a financial source cannot be edited; reverse or cancel its source first.')
    if (prior.dueOn < asOf || occurrence.dueOn < asOf) throw new RangeError('Historical occurrences cannot be edited or backdated.')
    if (prior.recurringExpenseId !== occurrence.recurringExpenseId || prior.scheduledOn !== occurrence.scheduledOn) {
      throw new RangeError('Occurrence identity and cadence date are immutable.')
    }
    if (occurrence.status !== prior.status) throw new RangeError('Occurrence status changes must use the corresponding repository operation.')
    const recurringOccurrences = snapshot.recurringOccurrences.slice()
    recurringOccurrences[index] = occurrence
    this.write({ ...snapshot, recurringOccurrences }, snapshot)
  }

  async updateFutureOccurrences(
    expenseId: string,
    fromOn: string,
    changes: { expectedAmountCents?: number; dueDay?: number },
    asOf: string,
  ): Promise<RecurringOccurrence[]> {
    if (!isDate(fromOn)) throw new RangeError('Effective date must be a valid YYYY-MM-DD date.')
    if (!isDate(asOf)) throw new RangeError('Edit date must be a valid YYYY-MM-DD date.')
    if (fromOn < asOf) throw new RangeError('Future-occurrence edits cannot begin before the current date.')
    if (changes.expectedAmountCents !== undefined) positiveCents(changes.expectedAmountCents)
    if (changes.dueDay !== undefined && (!Number.isSafeInteger(changes.dueDay) || changes.dueDay < 1 || changes.dueDay > 31)) {
      throw new RangeError('Due day must be an integer from 1 to 31.')
    }
    if (changes.expectedAmountCents === undefined && changes.dueDay === undefined) {
      throw new RangeError('Provide a new amount, due day, or both for the effective date.')
    }
    const snapshot = this.read()
    const expense = snapshot.recurringExpenses.find((item) => item.id === expenseId)
    if (!expense) throw new RangeError('Recurring expense does not exist.')
    const revision = {
      effectiveFrom: fromOn,
      ...(changes.expectedAmountCents !== undefined ? { expectedAmountCents: positiveCents(changes.expectedAmountCents) } : {}),
      ...(changes.dueDay !== undefined ? { dueDay: changes.dueDay } : {}),
    }
    const updatedExpense = { ...expense, changes: mergeRecurringExpenseChange(expense.changes, revision) }
    validateRecurringExpense(updatedExpense)
    const updateable = snapshot.recurringOccurrences.filter((item) =>
      item.recurringExpenseId === expenseId && item.scheduledOn >= fromOn && item.status !== 'paid' && item.status !== 'cancelled' && !item.actualSource,
    )
    const updated = updateable.map((item) => {
      const recomputed = createRecurringOccurrence(updatedExpense, item.scheduledOn)
      if (expense.amountMode === 'variable') {
        return {
          ...item,
          dueOn: recomputed.dueOn,
          expectedAmountCents: recomputed.expectedAmountCents,
        }
      }
      return {
        ...item,
        dueOn: recomputed.dueOn,
        expectedAmountCents: recomputed.expectedAmountCents,
        amountCents: recomputed.amountCents,
        allocations: recomputed.allocations,
      }
    })
    const byId = new Map(updated.map((item) => [item.id, item]))
    const recurringOccurrences = snapshot.recurringOccurrences.map((item) => byId.get(item.id) ?? item)
    this.write({
      ...snapshot,
      recurringExpenses: snapshot.recurringExpenses.map((item) => item.id === expenseId ? updatedExpense : item),
      recurringOccurrences,
    }, snapshot)
    return updated
  }

  async cancelRecurringOccurrence(id: string, asOf: string): Promise<void> {
    if (!isDate(asOf)) throw new RangeError('Cancellation date must be a valid YYYY-MM-DD date.')
    let snapshot = this.read()
    let index = snapshot.recurringOccurrences.findIndex((item) => item.id === id)
    if (index < 0) throw new RangeError('Recurring occurrence does not exist.')
    let prior = snapshot.recurringOccurrences[index]
    if (prior.status === 'paid' && prior.actualSource?.kind !== 'card_purchase') throw new RangeError('A paid occurrence cannot be cancelled.')
    if (prior.status === 'cancelled') return
    if (prior.actualSource?.kind === 'card_purchase') {
      await this.cancelCardPurchase(prior.actualSource.id, asOf)
      snapshot = this.read()
      index = snapshot.recurringOccurrences.findIndex((item) => item.id === id)
      prior = snapshot.recurringOccurrences[index]
    }
    const expectedSnapshot = snapshot
    if (prior.actualSource?.kind === 'ledger_entry') {
      const expenseId = prior.actualSource.id
      const expenseRecord = snapshot.transactions.find((item) => item.id === expenseId)
      if (!expenseRecord || expenseRecord.entry.kind !== 'expense') throw new RangeError('The canonical payable expense is missing.')
      const paidPayments = snapshot.ledgerMovements.filter((item): item is PayablePaymentEntry =>
        item.kind === 'transfer' && item.purpose === 'payable_settlement' && item.occurrenceId === id && item.status === 'paid',
      )
      if (paidPayments.length) throw new RangeError('An occurrence with actual payments cannot be cancelled; reverse the expense instead.')
      const activeReversals = snapshot.transactions.some((item) => item.entry.kind === 'expense_reversal' &&
        item.entry.reversesEntryId === expenseId && item.entry.status !== 'cancelled')
      if (activeReversals) throw new RangeError('An expense with an active reversal cannot be cancelled.')
      snapshot = {
        ...snapshot,
        transactions: snapshot.transactions.map((item) => item.id === expenseId
          ? { ...item, entry: { ...item.entry, status: 'cancelled' } }
          : item),
        receivables: snapshot.receivables.map((item) => item.sourceEntryId === expenseId
          ? { ...item, status: 'cancelled' }
          : item),
      }
    }
    const recurringOccurrences = snapshot.recurringOccurrences.slice()
    recurringOccurrences[index] = { ...prior, status: 'cancelled' }
    const auditLog = this.appendAudit(snapshot, {
      entityType: 'recurring_occurrence', entityId: id, action: 'cancelled',
      occurredAt: asOf, fromStatus: prior.status, toStatus: 'cancelled',
    })
    this.write({ ...snapshot, recurringOccurrences, auditLog }, expectedSnapshot)
  }
}
