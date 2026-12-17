import { LocalFinancialRepository } from './FinancialRepository.ts'
import type { TransactionRecord } from './transactionRecords.ts'

export interface TransactionRepository {
  list(): Promise<TransactionRecord[]>
  create(record: TransactionRecord): Promise<void>
  update(record: TransactionRecord): Promise<void>
}

export interface KeyValueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Backward-compatible name; Lançamentos and card data now use the same snapshot repository. */
export class LocalStorageTransactionRepository extends LocalFinancialRepository {}
