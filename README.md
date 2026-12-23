# RUNE — harness de IA no terminal e no navegador

Harness de agente de IA com duas interfaces sobre o mesmo núcleo: a TUI no terminal (Ink + React, visual DeepSeek) e a interface gráfica local no navegador (Modelo C, conversa limpa, tema claro e preto).

O RUNE nasceu dos harness anteriores do autor: a base geral e limpa do **SERAPH** + os módulos maduros do **FORJA** (bloqueio de comandos perigosos, certificados do sistema), sem o domínio de migração Power Apps do FORJA, e com os furos de segurança dos dois fechados.

## Como rodar

Requisitos: Node.js 20+.

```bash
npm install
npm run build
node dist/cli.js          # abre a TUI na pasta atual
node dist/cli.js C:\pasta\do\projeto
node dist/cli.js ui       # abre a interface gráfica no navegador
node dist/cli.js ui C:\pasta\do\projeto --port 4321 --no-open
```

### Comando `RUNE` em qualquer pasta (Windows)

Dá dois cliques em **`instalar-rune.cmd`** dentro da pasta do RUNE: ele instala, builda e faz `npm link`. Aí abre um cmd novo, em qualquer pasta, e digita:

```bat
RUNE
```

Ele abre a TUI na pasta atual e pergunta se quer abrir também a versão web no navegador (`s` abre, `n` fica só na TUI). `RUNE ui` abre só a web, `RUNE --help` mostra a ajuda — com argumento ele não pergunta nada. Manualmente é o mesmo: `npm install`, `npm run build`, `npm link` (ou `npm install -g .`).

Desenvolvimento: `npm run dev -- <pasta>` · Testes: `npm test` · Typecheck: `npm run typecheck`

### Publicar no GitHub (Windows)

Dentro da pasta do RUNE, roda:

```powershell
powershell -ExecutionPolicy Bypass -File .\publicar.ps1
```

Ele confere a versão no `package.json`, completa o `.gitignore` (`node_modules/`, `dist/`, `.rune/`), varre segredo (para e mostra o arquivo se achar chave), inicializa o git, commita, mescla o commit inicial do remoto **sem force push**, dá push na `main` e publica a tag da versão atual. Se a pasta da conversa tiver sido apagada, o RUNE recupera a pasta de trabalho sozinho e avisa — ou troca com `/pasta <caminho>` sem perder o histórico.

## Interface gráfica (Modelo C)

`rune ui` sobe um servidor **só em 127.0.0.1**, com token local por execução, e abre o navegador no link impresso no terminal. É a mesma conversa, sessões, provedores e chaves de `~/.rune` da TUI: sidebar de sessões e provedores, streaming com raciocínio recolhível, tool calls inline, aprovação com diff ("sempre permitir" nunca vale para bash), composer pill com Construir/Planejar, conectar provedor (incluindo os presets grátis e o login do Copilot) e o banner de atualização no topo com botão **Atualizar**.

Tema **claro e preto**, com alternância no botão ◐ ou no seletor Sistema/Claro/Preto da sidebar: a escolha fica lembrada, e "Sistema" segue o tema do sistema operacional. Nenhuma chave é exposta na página; ela só é enviada uma vez, pelo canal local com token, para o cofre de `~/.rune`.

## Provedores de IA

Dentro do RUNE, `/connect` (ou o botão **Conectar** na interface gráfica) adiciona um provedor:

| Provedor | Como entra |
|---|---|
| GitHub Copilot | login por device flow |
| OpenAI, Anthropic, OpenRouter, Groq, NVIDIA, DeepSeek, Gemini, Venice | chave de API (ou variável de ambiente, ex. `DEEPSEEK_API_KEY`) |
| Ollama / LM Studio (local) | sem chave, `localhost:11434` / `localhost:1234` |
| Outra API compatível com OpenAI | URL base + chave opcional |

`/models` lista os modelos de todos os provedores conectados. As chaves ficam fora do projeto, em `~/.rune` (DPAPI no Windows, arquivo `0600` nos outros sistemas), nunca no repositório.

### DeepSeek V4.1 Flash grátis (com limite, pra testar)

O `/connect` já traz presets prontos. O BeaverNet funciona **sem conta e sem chave**: escolhe ele, deixa a chave vazia e usa (sem chave o limite é menor e pode ter fila). Nos outros, cria a conta no provedor, pega a chave grátis e cola:

| Preset | Limite grátis (conferido em 23/12/2026) | Modelo padrão |
|---|---|---|
| BeaverNet | grátis **sem conta e sem chave** (é só conectar; chave `bn-` opcional aumenta o limite) | `blue/DeepSeek-V4.1-Flash` |
| Inferaft | 5M tokens/dia, sem cartão, até 30/03/2027 | `deepseek-v4.1-flash` |
| Munito AI | 1M tokens/dia | `deepseek-ai/deepseek-v4.1-flash-1214` |
| OrcaRouter | 50 requisições/dia, 10/min, sem cartão | `deepseek/deepseek-v4.1-flash-1214-free` |
| Vaaya | 200 mil tokens/dia, 30/min, chave pede GitHub com 90+ dias | `deepseek/deepseek-v4.1-flash:free` |
| Z.ai GLM | GLM-4.7-Flash/4.5-Flash/4.6V-Flash (visão) a US$ 0, sem cartão | `glm-4.7-flash` |
| Google Gemini | AI Studio, sem cartão, limite diário na conta | `gemini-3.8-flash` |
| Groq | ~100–1.000 req/dia, 200 mil tokens/dia por modelo, sem cartão | `openai/gpt-oss-120b` |
| OpenRouter | modelos `:free`, 50 req/dia sem cartão | `nvidia/nemotron-3.5-super-vl:free` |
| NVIDIA | GLM/Kimi/Nemotron, sem cartão, limite de ritmo | `z-ai/glm-5.3-flash` |
| SambaNova | 20 req/dia e 200 mil tokens/dia por modelo, sem cartão | `GLM-5.3` |
| Kilo Gateway | grátis **sem conta e sem chave**, modelos `:free`, 200 req/hora por IP | `kilo-auto/free` |
| Cohere | chave trial sem cartão, 1.000 chamadas/mês, 20 req/min | `command-a-plus-05-2026` |
| Cloudflare Workers AI | 10.000 Neurons/dia, sem cartão; cola `ACCOUNT_ID:TOKEN` | `@cf/openai/gpt-oss-120b` |
| SiliconFlow | conta Google/GitHub sem cartão; só modelos marcados free são US$ 0 | `deepseek-ai/DeepSeek-V4.1-Flash` |
| LLM7.io | token grátis, 100 mil tokens/dia nos modelos turbo | `gpt-oss:20b` |

O link pra pegar a chave de cada um aparece na tela do `/connect`.

Aviso: são provedores **de terceiros** — eles veem teus prompts, então não manda segredo nem código privado por eles. Os limites e os IDs de modelo mudam sem aviso (tirar o sufixo `-free`/`:free` do modelo pode virar cobrança), então confere na página do provedor se der erro 429/404.

## Atualização

Ao abrir, o RUNE procura em segundo plano uma versão nova nas releases de [theuslpszbr15/RUNE-harness](https://github.com/theuslpszbr15/RUNE-harness) (sem chave, falha em silêncio se estiver offline). Se tiver, aparece um aviso azul no topo: **clique nele, aperte `ctrl+g` ou digite `/update`**. Ele mostra o que vai fazer e só atualiza com a tua aprovação — `git pull` se for um checkout git, ou baixa a release e substitui os arquivos do programa; em seguida `npm install` + `npm run build`. Tuas chaves, conversas e configurações em `~/.rune` nunca são tocadas. No fim, fecha e abre o RUNE de novo.

## Modos e aprovação

- **Construir** (padrão): lê, edita e roda comandos, pedindo aprovação para o que muda o disco.
- **Planejar** (`tab`): só lê e pesquisa; ferramentas que mudam algo nem são oferecidas ao modelo.
- Aprovação mostra o **comando inteiro** e a **prévia do arquivo** (diff), nunca um resumo cortado.
- "Sempre permitir" vale por ferramenta, **nunca para o bash** — cada comando é diferente e sempre pergunta.
- Comandos perigosos (apagar a raiz do disco, formatar, desligar o PC…) são **bloqueados**; git destrutivo (`push --force`, `reset --hard`, `clean -f`) sempre confirma, mesmo com "aprovar tudo".
- **Acesso ao PC inteiro, com aprovação:** ler/escrever fora da pasta de trabalho (inclusive por symlink/junction apontando para fora) pede aprovação mostrando o **caminho absoluto** e nunca cai no "sempre permitir" — cada caminho de fora é uma decisão nova. Negou, nada acontece.
- Comando de terminal mostra a **saída ao vivo** enquanto roda e pode ser interrompido (`esc` na TUI, botão parar na web).
- Arquivos sensíveis (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `credentials*`) pedem aprovação para ler e são pulados na busca.
- Timeout de comando mata a árvore de processos inteira.

## Visual DeepSeek

Tema padrão `RUNE DeepSeek` (escuro) e `DeepSeek claro` (fundo branco, bolha do usuário azul pálida), em `/themes`. Azul só em ação: chip DeepThink, enviar `↑`, seleção e foco. O raciocínio do modelo aparece como bloco `◇ Pensou:` recolhível com `/thinking`. Temas próprios em `~/.rune/themes/<id>.json`.

## Estrutura

```
src/App.tsx        TUI principal
src/webui.ts       servidor local da interface gráfica (127.0.0.1 + token)
src/webpage.ts     página Modelo C (claro/preto), sem dependência externa
src/agent.ts       loop do agente + aprovações + bloqueio de perigo
src/tools.ts       read/write/edit/search/bash + trava de pasta + segredos
src/perigo.ts      comandos bloqueados / sempre confirmar (herdado do FORJA)
src/registry.ts    provedores, modelos, configuração
src/providers/     OpenAI-compatível, Anthropic, GitHub Copilot
src/store.ts       chaves (DPAPI/0600) e configurações em ~/.rune
src/themes.ts      temas (DeepSeek padrão + claro + custom)
src/extras.ts      monta MCP + todo + subagente por turno (web/TUI/headless)
src/mcp.ts         cliente MCP stdio (~/.rune/mcp.json)
src/vision.ts      anexos de imagem + suporte a visão por modelo
src/cost.ts        estimativa de custo por modelo/provedor
src/checkpoint.ts  undo persistente por sessão
src/headless.ts    rune run "tarefa" sem interface
tests/             suíte node:test + ink-testing-library
scripts/prints.tsx gera os frames usados nos prints
```

## Licença

MIT — veja [LICENSE](LICENSE).

## Novidades da 0.7.9

- **Trocar de modelo direto no chat**: o modal gigante de modelos virou um popover compacto (estilo Copilot) que abre do nome do modelo no topo ou do chip de modelo no composer — busca, modelos agrupados por provedor, nome limpo sem o prefixo `models/`, atual marcado com ✓ e clique troca na hora. Esc ou clique fora fecha. Na TUI o `/models` continua igual.
- **Gemini corrigido**: a lista do Google devolve ids como `models/gemini-…`, mas o endpoint de chat quer o id sem o prefixo — todo modelo escolhido da lista dava 404. Agora o prefixo sai na lista e no envio (config antiga com prefixo volta a funcionar sem reescolher), modelos que não são de chat (embedding, aqa, antigravity, deep-research…) saem da lista, a assinatura de pensamento das ferramentas do Gemini 3 é devolvida no turno seguinte e erro de chave/modelo vira frase clara em pt-BR dizendo o que fazer.
- **Link de pegar a chave bem visível no Conectar**: cada provedor da lista tem "Pegar chave ↗" e o formulário abre com um link grande "Criar conta e pegar a chave de API", clicável, abrindo no navegador. OpenAI, Anthropic, Venice e DeepSeek ganharam o link oficial que faltava.

## Novidades da 0.7.8

- **Mais 5 provedores grátis no `/connect`**, conferidos em 23/12/2026 sem chave pessoal (catálogo público ou o 401 esperado): **Kilo Gateway** sem conta e sem chave (200 req/hora por IP, ferramentas nativas funcionando no anônimo), **Cohere** trial (1.000 chamadas/mês), **Cloudflare Workers AI** (10 mil Neurons/dia; a chave cola no formato `ACCOUNT_ID:TOKEN`), **SiliconFlow** (modelos marcados free) e **LLM7.io** (100 mil tokens/dia nos turbo). Cada um com limite, aviso de terceiro e link de cadastro na tela. Fora da lista de propósito: Mistral, Cerebras, Hugging Face e GitHub Models acabaram com o grátis sem cartão em 2026.

## Novidades da 0.7.7

- **Arrasta arquivo pra janela**: imagem vira anexo; texto/código (até 200 KB) entra na mensagem em bloco com o nome do arquivo. Arquivo com nome de segredo (`.env`, `.pem`, `id_rsa`…) ou binário é recusado com aviso claro.
- **Painel lateral direito** (botão Painel no topo, Esc fecha): abas Arquivos (o que mudou nesta conversa + desfazer a última resposta), Tarefas e Memória. Em tela estreita vira sobreposição, sem espremer a conversa.
- **Ctrl+B** recolhe/expande a lateral no desktop (lembrado). Tela vazia com cards de ação e atalhos visíveis; sem provedor conectado, aviso com botão Conectar.
- **Chip da pasta** embaixo do composer (clique troca a pasta da conversa) + modo atual; aviso quando a pasta é a tua pasta de usuário. Mensagem tua ganha Copiar/Editar, e ao fim de um turno que mexeu em arquivos aparece a barra "N arquivos alterados" com Desfazer.

## Novidades da 0.7.1

- **Animação fluida, sem piscar**: o indicador de pensando/gerando/tentando de novo não é mais reinserido na página a cada pedaço da resposta (era isso que reiniciava os pontinhos e o brilho loucamente). O brilho varrendo o texto (shimmer) agora roda contínuo e sem salto no loop; se o navegador/sistema estiver com animação reduzida, o indicador fica estático e bonito em vez de piscar. Auditoria de motion na UI inteira: só `transform`/`opacity`, nada de `transition: all`, sem animação morta pesando.
- **Web abre na hora e provedores carregam**: a página não espera mais a checagem de atualização (roda em segundo plano) nem o provedor mais lento pra mostrar modelos (cada um aparece quando responde, com erro por provedor e cache). Medido: primeira carga de ~5,1s pra ~0,1s; lista de modelos de 20s pra teto de 6s e 4ms no cache.
- **TUI sem caixinha no cmd**: glifos e bordas que a fonte Consolas tem (nada de canto arredondado/braille), layout que ocupa a janela sem vazio morto, composer limpo e spinner fluido. O token da versão web não é mais impresso na tela.

## Novidades da 0.7.0

- **Imagem abre e é entendida**: clicar na imagem amplia (lightbox, Esc fecha); o DeepSeek V4.1 Flash do BeaverNet tem visão de verdade e recebe a imagem direto. Se o modelo escolhido for só de texto, o RUNE descreve a imagem pelo BeaverNet grátis (sem conta) e manda a descrição pra ele — nada de "não consigo abrir imagens".
- **Chats isolados de verdade**: cada conversa tem seu stream, fila, aprovações e indicador; dois chats respondem ao mesmo tempo, cada um no seu lugar, com pontinho laranja na sidebar mostrando quem está trabalhando. Corrigido também o erro que matava o envio na web (`aborter is not defined`).
- **Resposta não corta no meio**: o teto anônimo do BeaverNet é 512 tokens incluindo o raciocínio, então sem chave o raciocínio é desligado e, se ainda cortar no limite, o RUNE continua automaticamente de onde parou (com aviso e espera visível em fila 429) até terminar.
- **Mais provedores grátis no `/connect`**, com link de cadastro na tela: Z.ai GLM, Google Gemini (AI Studio), Groq, OpenRouter `:free`, NVIDIA e SambaNova, além dos que já tinha. Presets antigos conferidos (Inferaft/Vaaya/Munito: base URL certa, Munito agora no checkpoint 1214).

## Novidades da 0.6.0

- **Autoaprovar**: interruptor visível no composer da web (e `/auto` na web e na TUI). Ligado, o RUNE aprova **tudo** que pediria aprovação — comandos no terminal, arquivos fora da pasta, segredos e comandos destrutivos confirmáveis — com barra de aviso permanente e botão Desligar. Só o que é bloqueado de vez (ex.: apagar a raiz do disco) continua sem executar, porque isso nem aprovação libera. A escolha fica salva em `~/.rune`.
- **Nunca fica mudo**: indicador de pensando/gerando/trabalhando fixo e visível com tempo decorrido; provedor silencioso gera aviso de espera, timeout de 90s sem resposta com mensagem clara e botão **Tentar de novo**; fila 429 espera com contagem visível e tenta de novo sozinho (até 2x, espera de até 35s).
- **Terminal no Windows de verdade**: fallback `powershell.exe` (caminho absoluto do System32) → `pwsh` → `cmd.exe` → nomes no PATH, com erro claro se nenhum shell existir. Acabou o `spawn powershell.exe ENOENT` por PATH quebrado.
- **Saída de ferramenta colapsada** (padrão VS Code/forja): listagem ou saída longa vira uma linha-resumo (nome, alvo, status, linhas/tamanho) e só abre no clique — com rolagem interna e altura limitada; saída curta vem aberta e erro abre sozinho no trecho relevante. Na web a escolha é lembrada por ferramenta; na TUI, `/details` expande/recolhe e a preferência fica salva.
- **UI sem cara de IA**: subtração anti-slop — uma família neutra (papel quente / preto de verdade) + um acento ferrugem gasto só no Autoaprovar e no estado vivo, profundidade por hairlines em vez de sombra/glow, ferramentas como linhas de registro (sem card dentro de card), aprovação compacta com caminho quebrando dentro do card, tela vazia alinhada à esquerda com sugestões em lista, composer plano com scrollbar fina e discreta, raciocínio recolhido por padrão (clique pra ver), sem gradiente/beam/metal/gooey/emoji-ícone.

## Novidades da 0.4.0 (geral)

- **Pensando / gerando / trabalhando visíveis**: na web, indicador calmo com orbs, texto shimmer e tempo decorrido desde o clique (Pensando… → Gerando a resposta… → Trabalhando: ferramenta… → Esperando tua aprovação); na TUI, a linha de status mostra a mesma fase. Streaming fluido, sem pular layout, e o olho do boneco segue o mouse de leve (desliga em `prefers-reduced-motion`; sem piscar).
- **Paridade web × TUI**: comandos `/` na web com sugestões (`/new /models /connect /compact /export /undo /rename /remember /memory /retry /thinking /theme /help`, Ctrl+K), `@arquivo` com sugestões, fila de mensagens enquanto responde, Esc interrompe, ↑ volta nas mensagens anteriores, tokens/contexto visíveis, copiar/pedir de novo nas respostas, renomear conversa (duplo clique ou `/rename`), busca de sessões também no conteúdo.
- **Memória entre conversas**: `/remember <texto>` guarda em `~/.rune/memory.md` e entra no prompt de todas as conversas; `/memory` mostra.
- **Ferramentas**: `find_files` por glob (`*.test.ts`, `src/**/*.tsx`) e `search_files` com regex opcional.
- **Retry automático** uma vez em falha passageira do provedor/rede (5xx, conexão), com aviso na tela.

## Novidades da 0.5.0

- **Imagens com visão**: na web, botão **Imagem**, colar da área de transferência ou arrastar; na TUI, `@foto.png` na mensagem ou `/image <caminho>`. Só PNG/JPEG/WebP/GIF até 5 MB, validados pelos bytes reais (SVG e executável disfarçado são recusados, arquivo sensível nunca anexa). Se o modelo não suporta visão, o RUNE avisa claro e não manda a imagem cega. A imagem só vai no turno atual; a sessão guarda só nome/tamanho, nunca o base64.
- **MCP (stdio)**: servidores em `~/.rune/mcp.json` (`{"servers": {"nome": {"command": "npx", "args": ["-y", "pacote"], "env": {}, "disabled": false}}}`); no Windows, servidor via npx pode precisar de `"command": "npx.cmd"`. Ferramentas `mcp__servidor__ferramenta` pedem aprovação igual às nativas. `/mcp` lista, `/mcp on|off <nome>` liga/desliga (persiste), `/mcp reload` relê o arquivo. Servidor morto não derruba o RUNE e o `env` nunca aparece na tela.
- **Todo + subagente**: o agente mantém a lista de tarefas da sessão (ferramenta `todo`, visível na conversa; `/todo` mostra, `/todo clear` limpa) e pode delegar uma subtarefa isolada pra um subagente com contexto próprio (sem recursão: subagente não cria subagente; as ações dele pedem a mesma aprovação).
- **Custo em dinheiro**: ao lado dos tokens, estimativa `≈ US$ …` quando o preço do modelo é conhecido, `grátis` nos provedores grátis/locais, e nada inventado pra modelo desconhecido ou Copilot (assinatura).
- **Raciocínio persistido**: o `◇ Pensou` fica salvo na sessão e volta ao retomar a conversa, sem ser reenviado pra API por padrão.
- **Headless**: `rune run "tarefa" [--model x] [--provider y] [--cwd pasta] [--plan] [--yes] [--json]` roda sem interface, imprime só a resposta (ou um JSON) e sai com código 0/1/2. Sem `--yes`, ação que pediria aprovação é negada na hora; com `--yes`, só escritas dentro da pasta — bash, perigo e fora-da-pasta nunca são auto-aprovados.
- **Undo persistente**: cada turno grava checkpoint em `~/.rune/checkpoints/`; `/undo` restaura os arquivos mesmo depois de fechar e abrir o RUNE. Arquivo sensível nunca é copiado pro checkpoint.
