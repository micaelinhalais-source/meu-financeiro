# Domínio financeiro

Camada de regras puras, sem dependência de React, persistência ou serviços externos.

## Regras gerais

- Valores monetários são inteiros em centavos.
- Rateios fecham exatamente com a origem; os centavos residuais são distribuídos deterministicamente.
- Previstos, confirmados e pagos são estados distintos.
- Estornos apontam para a despesa original e respeitam os limites do total e de cada responsável.
- Recebíveis apontam para uma despesa ou compra original e não viram receita quando recebidos.

## Cartões e faturas

- A compra é a origem; as parcelas geradas são as despesas canônicas do razão.
- Cada parcela pertence à competência da fatura, inclusive as futuras.
- Compra no dia do fechamento entra na fatura que fecha naquele dia. Depois do fechamento, vai para a competência seguinte.
- Dias de fechamento e vencimento são limitados ao calendário do mês. Se o vencimento efetivo não for posterior ao fechamento, passa ao mês seguinte.
- O total devido à operadora é distinto da responsabilidade pessoal e dos recebíveis de terceiros. As responsabilidades somadas precisam fechar com o total da fatura.
- Pagamentos previstos e confirmados não reduzem o saldo pendente. Só valores pagos reduzem. Pagamentos ativos acumulados não podem ultrapassar o total.
- O limite disponível é manual e nunca é inferido pelas parcelas.

## Atualizações e cancelamentos

- Após o registro, valor, data, cartão, quantidade de parcelas e rateios da compra são imutáveis. Descrição e categoria podem ser alteradas; uma compra prevista pode ser confirmada.
- Cancelar uma compra cancela suas parcelas e o saldo não recebido dos recebíveis, preservando recebimentos já registrados. Não se permite cancelar enquanto houver pagamento ativo em uma das faturas envolvidas. Não existe cancelamento isolado de parcela nesta etapa.
- O repositório guarda eventos de atualização e cancelamento no histórico de auditoria. A persistência atual não oferece garantias de concorrência entre abas.
