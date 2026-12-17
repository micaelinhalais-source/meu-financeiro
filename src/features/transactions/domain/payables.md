# Liquidação de ocorrências a pagar

- Uma ocorrência paga fora do cartão gera uma única despesa canônica (`source.kind = recurring_occurrence`). Pagamentos reais são movimentos de transferência `payable_settlement`; não são despesas nem receitas.
- Pagamentos parciais ficam ligados à mesma ocorrência. A despesa e a ocorrência permanecem `confirmed` até que a soma efetivamente paga feche o total; então ambas passam a `paid`.
- `ExpenseEntry.occurredOn` e `dueOn` usam o vencimento da conta. Cada movimento de pagamento usa sua data efetiva.
- Uma compra no cartão guarda `sourceOccurrenceId`, e suas parcelas geradas pelo domínio são a única despesa no ledger. A ocorrência mantém o vencimento original; `CardPurchase.purchasedOn` determina o ciclo da fatura.
- Cancelar uma compra vinculada cancela as parcelas e reabre a ocorrência no estado anterior ao vínculo. A ocorrência pode então ser liquidada por outro meio. Pagamentos ativos de fatura continuam bloqueando o cancelamento conforme as regras existentes de Cartões.
- Recebíveis de despesas comuns referenciam a despesa canônica; recebíveis de compras no cartão continuam referenciando a compra. Collections existentes permanecem movimentos de recebível, nunca receitas.
- Estornos usam `createExpenseReversal` e preservam o lançamento original. Por enquanto, o estorno de uma despesa compartilhada é bloqueado enquanto houver recebíveis vinculados, pois ainda não há ajuste de recebível que preserve reembolsos já recebidos.

Os movimentos de liquidação reduzem a disponibilidade de caixa nos totais de transferências, enquanto a despesa aparece uma única vez na categoria de despesas. O `localStorage` não oferece atomicidade entre abas.
