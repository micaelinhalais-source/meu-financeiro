import type { MoneyCents } from './money.ts'

export type FinancialStatus = 'forecast' | 'confirmed' | 'paid' | 'cancelled'
export type Currency = 'BRL'

export interface Person {
  id: string
  userId: string
  name: string
  relationship?: string
}

export interface BankAccount {
  id: string
  userId: string
  name: string
  kind: 'checking' | 'savings' | 'cash'
  currency: Currency
}

export interface CreditCard {
  id: string
  userId: string
  kind: 'credit_card'
  name: string
  closingDay: number
  dueDay: number
  creditLimitCents?: MoneyCents
  /** Manual snapshot supplied by the user; never inferred from unbilled installments. */
  availableLimitCents?: MoneyCents
  currency: Currency
}

export type FinancialAccount = BankAccount | CreditCard

export type ResponsibilityOwner =
  | { kind: 'self' }
  | { kind: 'third_party'; personId: string }

export interface ResponsibilityAllocation {
  owner: ResponsibilityOwner
  amountCents: MoneyCents
}

export interface YearMonth {
  year: number
  month: number
}

export interface EntrySource {
  kind: 'manual' | 'recurring_occurrence' | 'card_installment' | 'card_statement_charge' | 'refund'
  id: string
}

interface LedgerEntryBase {
  id: string
  userId: string
  description: string
  amountCents: MoneyCents
  currency: Currency
  status: FinancialStatus
  occurredOn: string
  dueOn?: string
  categoryId?: string
  source?: EntrySource
}

export interface ExpenseEntry extends LedgerEntryBase {
  kind: 'expense'
  allocations: ResponsibilityAllocation[]
  accountId?: string
}

export interface IncomeEntry extends LedgerEntryBase {
  kind: 'income'
  accountId?: string
}

export interface AccountTransferEntry extends LedgerEntryBase {
  kind: 'transfer'
  purpose: 'account_transfer'
  fromAccountId: string
  toAccountId: string
}

export interface CardStatementPayment extends LedgerEntryBase {
  kind: 'transfer'
  purpose: 'card_statement_payment'
  fromAccountId: string
  cardId: string
  statementId: string
}

export interface ExpenseReversalEntry extends LedgerEntryBase {
  kind: 'expense_reversal'
  reversesEntryId: string
  allocations: ResponsibilityAllocation[]
}

export interface ReceivableCollectionEntry extends LedgerEntryBase {
  kind: 'receivable_collection'
  receivableId: string
  accountId: string
}

/** Cash movement that settles a payable without creating another expense. */
export interface PayablePaymentEntry extends LedgerEntryBase {
  kind: 'transfer'
  purpose: 'payable_settlement'
  occurrenceId: string
  paymentMethod: 'cash' | 'pix' | 'transfer'
  /** Free text until a bank-account module exists. */
  accountLabel?: string
}

export type LedgerEntry =
  | ExpenseEntry
  | IncomeEntry
  | AccountTransferEntry
  | CardStatementPayment
  | PayablePaymentEntry
  | ExpenseReversalEntry
  | ReceivableCollectionEntry

export interface CardPurchase {
  id: string
  userId: string
  cardId: string
  currency: Currency
  description: string
  categoryId: string
  purchasedOn: string
  amountCents: MoneyCents
  installmentCount: number
  /** Optional source occurrence when this purchase pays a recurring bill. */
  sourceOccurrenceId?: string
  allocations: ResponsibilityAllocation[]
  /** Optional local display labels keyed by third-party person ID. */
  personLabels?: Record<string, string>
  status: 'forecast' | 'confirmed' | 'cancelled'
}

export interface CardInstallment extends ExpenseEntry {
  purchaseId: string
  cardId: string
  sequence: number
  count: number
  billingMonth: YearMonth
}

export type CardStatementStatus = 'forecast' | 'open' | 'closed' | 'cancelled'

export interface CardStatement {
  id: string
  cardId: string
  billingMonth: YearMonth
  closingOn: string
  dueOn: string
  installmentIds: string[]
  additionalExpenseEntryIds: string[]
  status: CardStatementStatus
}

export type CardStatementDisplayStatus = CardStatementStatus | 'partially_paid' | 'paid'

export interface CardStatementBalance {
  totalCents: MoneyCents
  forecastPaymentsCents: MoneyCents
  confirmedPaymentsCents: MoneyCents
  paidCents: MoneyCents
  outstandingCents: MoneyCents
  status: CardStatementDisplayStatus
}

export interface CardStatementResponsibility {
  totalDueToIssuerCents: MoneyCents
  personalResponsibilityCents: MoneyCents
  thirdPartyReceivablesCents: MoneyCents
  amountsByPerson: { personId: string; amountCents: MoneyCents }[]
}

export interface Receivable {
  id: string
  userId: string
  personId: string
  /** Exactly one source reference must be present. */
  sourceEntryId?: string
  sourcePurchaseId?: string
  amountCents: MoneyCents
  dueOn?: string
  status: FinancialStatus
}

/** One canonical record for both receivable settlement and its cash movement. */
export type ReceivableSettlement = ReceivableCollectionEntry

export type RecurrenceFrequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly'
export type RecurringAmountMode = 'fixed' | 'variable'

export interface ResponsibilityShare {
  owner: ResponsibilityOwner
  weight: number
}

/** Effective-dated changes for generated and not-yet-generated occurrences. */
export interface RecurringExpenseChange {
  effectiveFrom: string
  expectedAmountCents?: MoneyCents
  dueDay?: number
}

export interface RecurringExpense {
  id: string
  userId: string
  description: string
  categoryId: string
  amountMode: RecurringAmountMode
  /** Optional estimate for variable bills; all values remain integer cents. */
  expectedAmountCents?: MoneyCents
  frequency: RecurrenceFrequency
  /** First scheduled date and the anchor for recurrence generation. */
  nextDueOn: string
  responsibilityShares: ResponsibilityShare[]
  changes?: RecurringExpenseChange[]
  active: boolean
}

export interface RecurringOccurrence {
  id: string
  recurringExpenseId: string
  /** Original cadence date; stays stable when the payable due date is edited. */
  scheduledOn: string
  description: string
  categoryId: string
  dueOn: string
  expectedAmountCents?: MoneyCents
  /** Known occurrence amount; absent until entered for a variable bill. */
  amountCents?: MoneyCents
  allocations?: ResponsibilityAllocation[]
  actualSource?: { kind: 'ledger_entry' | 'card_purchase'; id: string }
  statusBeforeSettlement?: 'forecast' | 'confirmed'
  status: FinancialStatus
}

export interface FinancialReminder {
  id: string
  userId: string
  title: string
  remindAt: string
  source: {
    kind: 'ledger_entry' | 'card_installment' | 'card_statement' | 'receivable' | 'recurring_occurrence'
    id: string
  }
  status: 'active' | 'dismissed' | 'cancelled'
}
