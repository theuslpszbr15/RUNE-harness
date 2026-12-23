import assert from 'node:assert/strict';
import {createServer, type Server} from 'node:http';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, afterEach, before, beforeEach, test} from 'node:test';
import {render} from 'ink-testing-library';
import React from 'react';
import {App} from '../src/App.tsx';
import {config, DEFAULT_CONFIG} from '../src/registry.ts';
import {newSession} from '../src/sessions.ts';
import {toolLabel} from '../src/ui/Blocks.tsx';
import {homeColumnWidth, logoSizeFor, maskedUrl, sidebarWidth, spinnerFrame} from '../src/ui/fit.ts';

let home = '';
let root = '';
let projects = '';
const previous = process.env['RUNE_HOME'];

before(() => {
	projects = mkdtempSync(join(tmpdir(), 'rune-tui-proj-'));
});

after(async () => {
	await sleep(300);
	rmSync(projects, {recursive: true, force: true, maxRetries: 20, retryDelay: 100});
});

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), 'rune-tui-'));
	root = mkdtempSync(join(projects, 'p-'));
	process.env['RUNE_HOME'] = home;
	process.env['RUNE_NO_UPDATE_CHECK'] = '1';
});

afterEach(() => {
	if (previous === undefined) delete process.env['RUNE_HOME'];
	else process.env['RUNE_HOME'] = previous;
	rmSync(home, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
});

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const settle = () => sleep(90);
type Rendered = ReturnType<typeof render>;

// Glyphs Consolas (the cmd default font) does not have: they showed as empty boxes.
const BANNED = /[✦⎇∴◇▣✱✕⚠⬆🖼↳✓╭╮╰╯\u2800-\u28ff]/;

function frame(app: Rendered): string {
	return (app.lastFrame() ?? '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
}

async function waitFor(app: Rendered, predicate: (screen: string) => boolean, ms = 15_000): Promise<string> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const screen = frame(app);
		if (predicate(screen)) {
			await settle();
			return frame(app);
		}
		await sleep(40);
	}
	throw new Error(`Tempo esgotado. Última tela:\n${frame(app)}`);
}

async function type(app: Rendered, text: string) {
	app.stdin.write(text);
	await settle();
}

async function resize(app: Rendered, columns: number, rows: number) {
	Object.defineProperty(app.stdout, 'columns', {value: columns, configurable: true});
	Object.defineProperty(app.stdout, 'rows', {value: rows, configurable: true});
	app.stdout.emit('resize');
	await settle();
}

function assertFits(screen: string, columns: number, rows: number) {
	const lines = screen.split('\n');
	assert.ok(lines.length <= rows - 1, `${lines.length} linhas numa janela de ${rows}`);
	for (const line of lines) assert.ok([...line].length <= columns, `linha com ${[...line].length} colunas numa janela de ${columns}: ${line}`);
	assert.ok(!BANNED.test(screen), 'glifo que a Consolas não tem apareceu na tela');
}

test('glifos seguros: spinner ASCII, ícones de ferramenta e URL mascarada', () => {
	for (let tick = 0; tick < 8; tick++) assert.ok(['|', '/', '-', '\\'].includes(spinnerFrame(tick)), `spinner ${tick}`);
	assert.equal(toolLabel('search_files', 'buscar foo').icon, '?');
	assert.equal(toolLabel('mcp__x', 'algo').icon, '>');
	assert.equal(maskedUrl('http://127.0.0.1:4321/?token=SEGREDO-DE-TESTE'), 'http://127.0.0.1:4321/');
	assert.equal(maskedUrl('http://user:pass@127.0.0.1:4321/app?token=x#frag'), 'http://127.0.0.1:4321/app');
	assert.equal(maskedUrl('não é url?token=x'), 'não é url');
	assert.equal(logoSizeFor(50), 'full');
	assert.equal(logoSizeFor(24), 'name');
	assert.equal(logoSizeFor(20), 'mini');
	assert.equal(sidebarWidth(200), 40);
	assert.equal(sidebarWidth(120), 34);
	assert.ok(homeColumnWidth(200, true) > homeColumnWidth(120, true));
	assert.ok(homeColumnWidth(48, false) <= 44);
});

test('home aproveita a janela em 80x24, 120x40, 200x50 e estreito 48x20', async () => {
	const cases: {columns: number; rows: number; sidebar: boolean; panels: boolean; minFull: number}[] = [
		{columns: 80, rows: 24, sidebar: false, panels: false, minFull: 12},
		{columns: 120, rows: 40, sidebar: true, panels: true, minFull: 26},
		{columns: 200, rows: 50, sidebar: true, panels: true, minFull: 30},
		{columns: 48, rows: 20, sidebar: false, panels: false, minFull: 7},
	];
	for (const item of cases) {
		const app = render(<App cwd={root} />);
		await settle();
		await resize(app, item.columns, item.rows);
		const screen = frame(app);
		assertFits(screen, item.columns, item.rows);
		assert.match(screen, /Pergunte qualquer coisa/, `${item.columns}x${item.rows}: composer sumiu`);
		assert.match(screen, /x sair/, `${item.columns}x${item.rows}: botão sair sumiu`);
		assert.equal(screen.includes('Contexto'), item.sidebar, `${item.columns}x${item.rows}: sidebar`);
		assert.equal(screen.includes('Comece por'), item.panels, `${item.columns}x${item.rows}: painéis`);
		if (item.sidebar) {
			assert.match(screen, /Atalhos/);
			assert.match(screen, /Comandos/);
		}
		const full = screen.split('\n').filter(line => line.trim()).length;
		assert.ok(full >= item.minFull, `${item.columns}x${item.rows}: só ${full} linhas com conteúdo (vazio morto)`);
		app.unmount();
		await settle();
	}
});

test('home estreita usa logo mini sem cortar; 80 colunas mostra o wordmark inteiro', async () => {
	const app = render(<App cwd={root} />);
	await settle();
	await resize(app, 48, 20);
	assert.match(frame(app), /\* RUNE · harness de IA no terminal/);
	assert.match(frame(app), /Pergunte qualquer coisa…\s*│/, 'placeholder não pode quebrar no meio da palavra');
	await resize(app, 80, 24);
	const screen = frame(app);
	assert.ok(screen.includes('██████╗'), 'primeira linha do wordmark cortada');
	assert.match(screen, /harness de IA no terminal/);
	app.unmount();
});

test('chat: sidebar quando cabe, cabeçalho quando não cabe, composer sempre visível', async () => {
	const session = newSession(root);
	session.messages = [
		{role: 'user', content: 'oi, explica esse projeto'},
		{role: 'assistant', content: 'Claro. É um harness de IA no terminal.'},
	];
	const app = render(<App cwd={root} initialSession={session} />);
	await settle();
	await resize(app, 200, 50);
	let screen = frame(app);
	assertFits(screen, 200, 50);
	assert.match(screen, /Contexto/);
	assert.match(screen, /Arquivos alterados/);
	assert.match(screen, /Pergunte qualquer coisa/);
	await resize(app, 80, 24);
	screen = frame(app);
	assertFits(screen, 80, 24);
	assert.ok(!screen.includes('Contexto'), 'sidebar não cabe em 80 colunas');
	assert.match(screen, /oi, explica esse projeto\s+sem modelo/, 'cabeçalho com título e modelo');
	assert.match(screen, /Pergunte qualquer coisa/);
	await resize(app, 48, 20);
	screen = frame(app);
	assertFits(screen, 48, 20);
	assert.match(screen, /Pergunte qualquer coisa/);
	app.unmount();
});

test('redimensionar em sequência não quebra nem perde o texto digitado', async () => {
	const app = render(<App cwd={root} />);
	await settle();
	await type(app, 'texto que fica');
	for (const [columns, rows] of [[200, 50], [48, 20], [120, 40], [80, 24]] as const) {
		await resize(app, columns, rows);
		const screen = frame(app);
		assertFits(screen, columns, rows);
		assert.match(screen, /texto que fica/, `texto sumiu em ${columns}x${rows}`);
		assert.ok(screen.includes('┌') && screen.includes('└'), `borda do composer sumiu em ${columns}x${rows}`);
	}
	app.unmount();
});

test('composer limpo: sem chip falso, borda simples e enviar na borda direita', async () => {
	const app = render(<App cwd={root} />);
	await settle();
	const screen = frame(app);
	assert.ok(!screen.includes('DeepThink'), 'chip decorativo sem função');
	assert.ok(screen.includes('┌') && !screen.includes('╭'), 'borda arredondada vira caixinha na Consolas');
	const meta = screen.split('\n').find(line => line.includes('↑')) ?? '';
	assert.ok(meta.indexOf('↑') > 60, `seta de enviar não está na direita: ${meta}`);
	assert.match(meta, /Construir · nenhum modelo · \/connect/);
	app.unmount();
});

test('navegação: ctrl+p abre a paleta, escolhe tema, esc fecha overlays', async () => {
	const app = render(<App cwd={root} />);
	await settle();
	await type(app, '\u0010');
	await waitFor(app, screen => screen.includes('Comandos'));
	await type(app, 'themes');
	await type(app, '\r');
	await waitFor(app, screen => screen.includes('Temas'));
	app.stdin.write('\u001b');
	await waitFor(app, screen => !screen.includes('Temas') && screen.includes('Pergunte qualquer coisa'));
	await type(app, '/help');
	await type(app, '\r');
	await waitFor(app, screen => screen.includes('Ajuda'));
	app.stdin.write('\u001b');
	await waitFor(app, screen => !screen.includes('Ajuda'));
	await type(app, '\u0010');
	await waitFor(app, screen => screen.includes('Comandos'));
	app.stdin.write('\u001b');
	await waitFor(app, screen => !screen.includes('paleta') && screen.includes('Pergunte qualquer coisa'));
	app.unmount();
});

test('ctrl+j quebra linha sem enviar; Delete apaga pra frente', async () => {
	const app = render(<App cwd={root} />);
	await settle();
	await type(app, 'linha um');
	await type(app, '\n');
	await type(app, 'linha dois');
	let screen = frame(app);
	assert.match(screen, /linha um/);
	assert.match(screen, /linha dois/);
	assert.match(screen, /harness de IA no terminal/, 'ctrl+j enviou a mensagem');
	app.unmount();
	await settle();

	const app2 = render(<App cwd={root} />);
	await settle();
	await type(app2, 'abc');
	await type(app2, '\u001b[D');
	await type(app2, '\u001b[3~');
	screen = frame(app2);
	assert.ok(!screen.includes('abc'), `Delete não apagou pra frente:\n${screen}`);
	assert.match(screen, /ab/);
	app2.unmount();
});

test('sugestões em janela estreita cabem sem estourar', async () => {
	const app = render(<App cwd={root} />);
	await settle();
	await resize(app, 48, 20);
	await type(app, '/');
	const screen = frame(app);
	assertFits(screen, 48, 20);
	assert.match(screen, /\/connect/);
	app.unmount();
});

test('ctrl+c sai do modo de seleção e a digitação volta', async () => {
	const app = render(<App cwd={root} />);
	await settle();
	await type(app, '\u0013');
	// The frozen selection frame is followed by the mouse-off sequence on stdout.
	assert.ok(app.frames.some(item => item.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').includes('seleção · esc voltar')));
	await type(app, 'ignorado');
	assert.ok(!frame(app).includes('ignorado'));
	await type(app, '\u0003');
	await type(app, 'voltou');
	assert.match(frame(app), /voltou/);
	app.unmount();
});

type Sent = {role: string; content?: string | null};
type Reply = {send: (delta: unknown) => void; end: () => void};

async function fakeServer(answer: (messages: Sent[], reply: Reply, call: number) => void): Promise<{server: Server; url: string}> {
	const server = createServer((request, response) => {
		let body = '';
		request.on('data', chunk => (body += chunk));
		request.on('end', () => {
			const messages = ((JSON.parse(body || '{}') as {messages?: Sent[]}).messages ?? []).map(message => ({role: message.role, content: message.content}));
			response.setHeader('Content-Type', 'text/event-stream');
			const reply: Reply = {
				send: delta => response.write(`data: ${JSON.stringify({choices: [{delta}]})}\n\n`),
				end: () => response.end('data: [DONE]\n\n'),
			};
			answer(messages, reply, 0);
		});
	});
	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	return {server, url: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/v1`};
}

function useServer(url: string) {
	config.write({...DEFAULT_CONFIG, provider: 'custom-teste', model: 'modelo-falso', custom: [{id: 'custom-teste', label: 'Teste', kind: 'openai', baseUrl: url, keyless: true}]});
}

test('aprovação negada: status pede aprovação, arquivo não é gravado', async () => {
	let calls = 0;
	const {server, url} = await fakeServer((messages, reply) => {
		calls += 1;
		if (!messages.some(message => message.role === 'tool')) {
			reply.send({tool_calls: [{index: 0, id: 'c1', function: {name: 'write_file', arguments: JSON.stringify({path: 'novo.txt', content: 'criado'})}}]});
		} else {
			reply.send({content: 'Tudo bem, não gravei.'});
		}
		reply.end();
	});
	try {
		useServer(url);
		const app = render(<App cwd={root} />);
		await settle();
		await type(app, 'crie novo.txt');
		await type(app, '\r');
		const asking = await waitFor(app, screen => screen.includes('Permitir esta ação?'));
		assert.match(asking, /esperando tua aprovação/, 'status devia destacar a aprovação, não a ferramenta');
		assert.ok(!BANNED.test(asking));
		await type(app, 'n');
		const done = await waitFor(app, screen => screen.includes('não gravei'));
		assert.match(done, /\(negado\)/);
		assert.ok(!existsSync(join(root, 'novo.txt')), 'gravou mesmo negado');
		assert.ok(calls >= 2);
		app.unmount();
	} finally {
		server.closeAllConnections();
		server.close();
	}
});

test('durante a resposta, comando da paleta entra na fila; esc interrompe e a fila anda', async () => {
	const {server, url} = await fakeServer((_messages, reply) => {
		reply.send({content: 'resposta parcial'});
		// Never ends: the turn only stops via esc.
	});
	try {
		useServer(url);
		const app = render(<App cwd={root} />);
		await settle();
		await type(app, 'conte uma história');
		await type(app, '\r');
		await waitFor(app, screen => screen.includes('resposta parcial'));
		await type(app, '\u0010');
		assert.match(frame(app), /Comandos/);
		await type(app, 'new');
		await type(app, '\r');
		const queued = await waitFor(app, screen => screen.includes('na fila: /new'));
		assert.ok(!queued.includes('harness de IA no terminal'), '/new rodou no meio do turno');
		app.stdin.write('\u001b');
		const homeScreen = await waitFor(app, screen => screen.includes('harness de IA no terminal') && screen.includes('Pergunte qualquer coisa'));
		assert.ok(!homeScreen.includes('na fila'));
		app.unmount();
	} finally {
		server.closeAllConnections();
		server.close();
	}
});
