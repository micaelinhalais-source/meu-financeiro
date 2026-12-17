export const transactionCategories = {
  expense: [
    { id: 'food', label: 'Alimentação' },
    { id: 'transport', label: 'Transporte' },
    { id: 'housing', label: 'Moradia e contas' },
    { id: 'health', label: 'Saúde' },
    { id: 'leisure', label: 'Lazer' },
    { id: 'shopping', label: 'Compras' },
    { id: 'services', label: 'Serviços' },
    { id: 'other-expense', label: 'Outros' },
  ],
  income: [
    { id: 'salary', label: 'Salário' },
    { id: 'other-income', label: 'Outras receitas' },
  ],
} as const

export const paymentMethodLabels = {
  cash: 'Dinheiro',
  debit: 'Cartão de débito',
  pix: 'PIX',
  transfer: 'Transferência',
  credit_card: 'Cartão de crédito',
  refund: 'Estorno',
} as const

export const transactionStatusLabels = {
  forecast: 'Previsto',
  confirmed: 'Confirmado',
  paid: 'Pago',
  cancelled: 'Cancelado',
  reversed: 'Estornado',
  all: 'Todos os status',
} as const

export const demoTransactionExamples = [
  { date: '2026-12-05', description: 'Mercado (exemplo)', category: 'Alimentação', type: 'Despesa', amount: 'R$ 185,40', status: 'Pago' },
  { date: '2026-12-10', description: 'Salário (exemplo)', category: 'Salário', type: 'Receita', amount: 'R$ 3.200,00', status: 'Previsto' },
  { date: '2026-12-12', description: 'Transporte (exemplo)', category: 'Transporte', type: 'Despesa compartilhada', amount: 'R$ 48,00', status: 'Confirmado' },
] as const
