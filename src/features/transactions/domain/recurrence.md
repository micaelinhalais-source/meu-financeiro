# Regras de recorrência

- `RecurringExpense` é o modelo; `RecurringOccurrence` é um compromisso individual, persistido com cópia da descrição e categoria vigentes na geração.
- A geração usa a data inicial como âncora. Datas mensais, trimestrais e anuais são limitadas ao último dia disponível no mês, sem deslocar a âncora dos meses seguintes.
- O ID de uma ocorrência deriva do modelo e da data original agendada (`scheduledOn`). Editar o vencimento altera `dueOn`, sem mudar a identidade nem permitir duplicação numa nova geração.
- Uma despesa fixa exige valor previsto em centavos. Uma variável pode ter previsão, mas não recebe valor efetivo por inferência. O valor e o rateio podem ser preenchidos por ocorrência.
- Rateios são calculados pelos pesos de responsabilidade e validados para fechar exatamente com o valor em centavos.
- `overdue` é um estado de apresentação derivado de `dueOn` e do estado persistido. Não é salvo no snapshot.
- Edições futuras são limitadas por uma data efetiva e não alcançam ocorrências pagas ou canceladas. Ocorrências pagas e canceladas são imutáveis; ocorrências anteriores à data de edição não podem ser alteradas.
- Cancelar o modelo desativa novas gerações e cancela apenas ocorrências não pagas com vencimento na data efetiva ou depois dela. Os registros permanecem no histórico.

## Persistência local

Snapshots v2/v1 encontrados sem snapshot v3 nem evidencia confiavel de inicializacao ficam bloqueados: nao e possivel distinguir uma primeira migracao da perda de um v3 mais recente. A origem antiga permanece intacta para recuperacao manual. Snapshots v3 validos lidos recebem a evidencia `meu-financeiro:financial-data:v3:initialized`; se essa evidencia existe e v3 esta ausente, ou se v3 esta vazio, a leitura falha sem migrar v2/v1.

O repositório continua usando `localStorage` no navegador. As comparações de snapshot detectam algumas gravações desatualizadas, mas não oferecem atomicidade entre abas, sincronização entre dispositivos ou backup permanente.

## Effective dates and recovery safety

Future edits are stored as model revisions with `effectiveFrom` and apply by scheduled date (`scheduledOn`). Later generation uses the latest applicable revision. Existing unpaid occurrences with no financial source are updated; paid, cancelled, or financially linked occurrences remain unchanged. Earlier history is immutable.

Snapshot recovery from v2 or v1 is allowed only when the current v3 data is fully comparable and exactly matches the older source, with no newer recurrence data, unknown fields, or missing financial records. Unreadable or divergent snapshots block recovery. Current and source bytes are preserved; a backup is written before any proven-safe restore. A blocked recovery remains an error to the application and requires later manual recovery.

Recurring expense reversals are limited to the amount actually paid, less prior reversals. Shared reversals that adjust receivables and cash refund accounting are not supported and must remain blocked in a future interface until those financial flows exist.
