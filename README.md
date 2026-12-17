# Meu Financeiro

Aplicação de organização financeira pessoal desenvolvida com React, TypeScript e Vite.

## Estado atual

- **Dashboard:** apresenta resumos e compromissos com dados demonstrativos.
- **Lançamentos:** permite trabalhar com receitas e despesas e consultar os registros financeiros.
- **Cartões e faturas:** inclui compras à vista e parceladas, faturas, pagamentos e recebíveis.
- **Contas recorrentes:** as regras de domínio, persistência de ocorrências, pagamentos e vínculos com compras de cartão estão implementados. A interface dedicada de Contas a Pagar ainda não está disponível.

Os lançamentos, cartões e demais dados financeiros registrados pela aplicação são persistidos no `localStorage` do navegador. Esses dados ficam no navegador e dispositivo em uso; não há sincronização com servidor nem backup automático. Os valores exibidos pelo dashboard são fictícios.

## Desenvolvimento

Requer Node.js e npm.

```sh
npm install
npm run dev
```

## Testes, lint e build

```sh
npm test
npm run lint
npm run build
```

## Estrutura

- `src/app`: composição da aplicação e rotas.
- `src/components`: componentes compartilhados e layout.
- `src/features`: dashboard, lançamentos, cartões, domínio financeiro e outras áreas da aplicação.
- `src/features/transactions/domain`: regras financeiras independentes da interface e da persistência.
- `src/features/transactions/application`: casos de uso e repositório financeiro local.
- `src/services`: espaço para integrações externas futuras.
- `src/lib`: utilitários compartilhados.
- `src/styles`: estilos globais e de acessibilidade.
- `tests`: testes automatizados de domínio e funcionalidades.

## Integrações futuras

Supabase e WhatsApp Business são possibilidades futuras. Nenhuma dessas integrações está conectada ou implementada nesta versão; os documentos em `src/services` são referências para trabalho posterior.
