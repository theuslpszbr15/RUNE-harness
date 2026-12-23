# AGENTS.md — RUNE

- TypeScript strict, ESM (imports com `.js`), Ink 6 + React 19. Tabs para indentar.
- Textos para o usuário em português do Brasil; comentários em inglês, curtos, só o porquê.
- Rodar: `npm run dev -- <pasta>`; checar: `npm run typecheck`, `npm run build`, `npm test`.
- Segurança não regride: aprovação com diff/comando inteiro, "sempre" nunca para bash, trava de pasta com realpath, segredo pede aprovação, perigo bloqueia. Exceção escolhida pelo usuário: Autoaprovar (`/auto`, interruptor na web) aprova tudo que pediria aprovação; bloqueado nunca roda.
- Visual: TUI DeepSeek (azul #4D6BFE só em ação, composer de borda simples (Consolas do cmd nao tem canto arredondado), raciocínio visível); UI web um sistema só em src/webpage.ts (neutro cinza claro/preto, um acento azul #4D6BFE só em enviar/autoaprovar/estado vivo, hairlines, ferramenta em linha-resumo fechada, raciocínio recolhido, sem faixa de autoaprovar — só o interruptor), tema claro e preto com alternância lembrada (Sistema/Claro/Preto).
- Testes usam `RUNE_HOME` temporário.
