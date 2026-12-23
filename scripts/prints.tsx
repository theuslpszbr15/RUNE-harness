import {mkdtempSync, mkdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {render} from 'ink-testing-library';
import React from 'react';
import {App} from '../src/App.js';
import {themeById} from '../src/themes.js';
import {BlockView} from '../src/ui/Blocks.js';
import {ApprovalBox} from '../src/ui/Chrome.js';
import {findTool} from '../src/tools.js';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const out = process.argv[2] ?? join(tmpdir(), 'rune-prints');
mkdirSync(out, {recursive: true});
process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-home-'));
const root = mkdtempSync(join(tmpdir(), 'rune-proj-'));
writeFileSync(join(root, 'ola.ts'), 'export const ola = 1;\n');

function save(nome: string, frame: string) {
	writeFileSync(join(out, nome + '.txt'), frame.replace(/\u001b\[[0-9;]*m/g, ''));
	console.log(nome, frame.split('\n').length, 'linhas');
}

// 1. Tela inicial
const app = render(<App cwd={root} />);
await sleep(300);
save('01-tela-inicial', app.lastFrame() ?? '');
// 2. Comandos
app.stdin.write('/');
await sleep(300);
save('02-comandos', app.lastFrame() ?? '');
app.unmount();

// 3. Aprovação com diff (write_file)
const tema = themeById('rune');
const resumoWrite = findTool('write_file')!.summarize({path: 'src/ola.ts', content: 'export const ola = 2;\nexport const tchau = 3;\n'});
const aprov = render(<ApprovalBox theme={tema} name="write_file" summary={resumoWrite} onAnswer={() => {}} />);
await sleep(150);
save('03-aprovacao-diff', aprov.lastFrame() ?? '');
aprov.unmount();

// 4. Aprovação de bash perigoso (comando inteiro, sem "sempre")
const comando = 'git push --force origin main && echo ' + 'x'.repeat(60);
const aprovBash = render(<ApprovalBox theme={tema} name="bash" summary={`⚠ git push forçado reescreve o histórico no servidor\n$ ${comando}`} onAnswer={() => {}} />);
await sleep(150);
save('04-aprovacao-bash', aprovBash.lastFrame() ?? '');
aprovBash.unmount();

// 5. Conversa: usuário, raciocínio DeepThink, ferramenta, resposta
const conversa = render(
	<React.Fragment>
		<BlockView theme={tema} showThinking details={false} block={{id: 1, turn: 1, kind: 'user', text: 'cria um arquivo ola.ts e roda os testes', attached: [], mode: 'build'}} />
		<BlockView theme={tema} showThinking details={false} block={{id: 2, turn: 1, kind: 'thinking', text: 'Vou criar o arquivo, depois rodar a suíte para confirmar.'}} />
		<BlockView theme={tema} showThinking details={false} block={{id: 3, turn: 1, kind: 'tool', name: 'write_file', summary: 'gravar ola.ts', status: 'done', output: 'Gravado: ola.ts'}} />
		<BlockView theme={tema} showThinking details={false} block={{id: 4, turn: 1, kind: 'assistant', text: 'Pronto: criei **ola.ts** e os testes passaram (83/83).'}} />
	</React.Fragment>,
);
await sleep(150);
save('05-conversa', conversa.lastFrame() ?? '');
conversa.unmount();
console.log('prints em', out);
