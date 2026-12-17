# Lançamentos, cartões e faturas

`TransactionRepository` é a porta usada por Lançamentos. `LocalFinancialRepository` grava lançamentos, cartões, compras, parcelas, faturas, recebíveis e movimentos numa fonte local versionada.

## Compras e parcelas

`registerCardPurchase` valida e grava compra, parcelas, faturas e recebíveis no mesmo snapshot. As parcelas são as despesas canônicas do razão; a compra permanece como origem e não é inserida novamente como despesa.

`updateCardPurchase` permite editar descrição e categoria e promover uma compra prevista para confirmada. Valor, data, cartão, número de parcelas e rateio ficam imutáveis após o registro, para preservar as responsabilidades originais. `cancelCardPurchase` cancela a compra e suas parcelas, cancela previsões de recebimento ainda não realizadas e encerra o saldo restante dos recebíveis sem apagar os valores já recebidos. A compra não pode ser cancelada enquanto houver pagamento ativo em uma fatura relacionada.

## Faturas e recebimentos

`recordCardStatementPayment` registra pagamento como transferência. `updateCardStatementPayment` altera o estado do pagamento sem criar outro movimento. Previsões e confirmações não reduzem o saldo; somente valores pagos reduzem. O limite é validado contra a fatura.

`recordReceivableCollection` registra cada recebimento como movimento de caixa do tipo `receivable_collection`, nunca como receita. Recebimentos parciais mantêm o saldo aberto; o estado passa a pago quando o total efetivamente recebido fecha o recebível. Os movimentos antigos não são apagados.

## Integridade, migração e recuperação

O snapshot é validado ao carregar e antes de gravar. A validação cruza cartões, compras, parcelas, faturas, pagamentos, recebíveis e recebimentos. Dados inválidos não são corrigidos nem sobrescritos automaticamente.

Snapshots v2/v1 encontrados sem snapshot v3 nem evidencia confiavel de inicializacao ficam bloqueados: nao e possivel distinguir uma primeira migracao da perda de um v3 mais recente. A origem antiga permanece intacta para recuperacao manual. Snapshots v3 validos lidos recebem a evidencia `meu-financeiro:financial-data:v3:initialized`; se essa evidencia existe e v3 esta ausente, ou se v3 esta vazio, a leitura falha sem migrar v2/v1.

As gravações comparam o snapshot lido com o valor armazenado antes de gravar, o que detecta algumas alterações concorrentes já visíveis. Essa comparação não é atômica: duas abas ainda podem gravar entre a comparação e a gravação. O `localStorage` também é local ao navegador e dispositivo, pode ser apagado, não oferece backup nem sincronização e está sujeito a limites de espaço. Não deve ser tratado como armazenamento financeiro definitivo.

## Payables recovery and reversals

Recovery from the v2 snapshot or v1 legacy records is allowed only when all current financial fields are comparable and match the older source exactly. Any newer cards, purchases, payments, receivables, recurrence data, unknown fields, or unreadable data blocks recovery. No source is deleted, and the invalid current bytes are backed up before a proven-safe restore. If recovery is blocked, repository reads remain errors; the app must not continue with a partial snapshot as if recovery succeeded.

Recurring-expense reversals cannot exceed the amount actually paid after previous reversals. Shared reversals that require receivable adjustments and cash refunds remain unsupported and must stay unavailable in the UI.

## Idempotency and cross-tab limits

Movement IDs provide duplicate protection when the caller retries with the same ID. The repository cannot recognize the same real-world payment submitted with a new ID; different IDs may be separate legitimate partial payments. Callers must retain and reuse an operation ID on retries. There is no independent idempotency token in the current payment/collection API.

The v3 initialization key is evidence only; it is not a recovery copy. It helps detect a missing v3 snapshot when the key remains present. If both the v3 data and this evidence are removed, localStorage cannot prove that v3 existed before. Existing v1/v2 data without v3 evidence is therefore blocked as ambiguous rather than migrated automatically.

Writes compare the snapshot before committing, but localStorage offers no atomic compare-and-swap. Another tab can write between the comparison and the final setItem, including during explicit recovery. This best-effort check does not guarantee safe concurrent writes; a transactional shared store is required for that guarantee.