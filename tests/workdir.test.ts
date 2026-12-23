import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {runTurn} from '../src/agent.js';
import {config} from '../src/registry.js';
import {loadSession, newSession, saveSession, setSessionCwd} from '../src/sessions.js';
import {runShell} from '../src/tools.js';
import {pastaExiste, resolverPastaTrabalho} from '../src/workdir.js';
import {startWebUi} from '../src/webui.js';
import type {AgentEvent, ChatRequest, Provider} from '../src/types.js';

process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-workdir-home-'));
process.env['RUNE_NO_UPDATE_CHECK'] = '1';

function pasta(nome: string): string {
	return mkdtempSync(join(tmpdir(), nome));
}

test('pasta morta: resolver troca pra pasta aberta e avisa em pt-BR', () => {
	const viva = pasta('rune-viva-');
	const morta = join(pasta('rune-pai-'), 'rune-0.2.2');
	const resolvida = resolverPastaTrabalho(morta, viva);
	assert.equal(resolvida.root, viva);
	assert.equal(resolvida.morta, morta);
	assert.match(resolvida.aviso ?? '', /não existe mais/);
	assert.match(resolvida.aviso ?? '', /rune-0\.2\.2/);
	assert.match(resolvida.aviso ?? '', /\/pasta/);
	// Alive folder: no swap, no warning.
	assert.deepEqual(resolverPastaTrabalho(viva, pasta('rune-outra-')), {root: viva});
	// A file where the folder was is not a workdir either.
	assert.equal(pastaExiste(join(viva, 'nada.txt')), false);
});

test('pasta apagada no meio da sessão: terminal recupera e roda, sem ENOENT cru', async () => {
	const viva = pasta('rune-viva-');
	const morta = pasta('rune-morta-');
	rmSync(morta, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	const saida = await runShell('echo terminal-de-volta', morta, new AbortController().signal, 10_000);
	assert.match(saida, /terminal-de-volta/);
	assert.match(saida, /\[aviso\] A pasta desta conversa não existe mais/);
	assert.doesNotMatch(saida, /spawn .* ENOENT/);
	assert.ok(existsSync(viva));
});

test('agente: pasta apagada entre turnos recupera antes da ferramenta e persiste a troca', async () => {
	const viva = pasta('rune-viva-');
	const morta = pasta('rune-morta-');
	rmSync(morta, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	const eventos: AgentEvent[] = [];
	let trocou = '';
	let passo = 0;
	const provider: Provider = {
		id: 'fake',
		async listModels() { return [{id: 'fake'}]; },
		async chat(_request: ChatRequest) {
			passo += 1;
			if (passo === 1) {
				return {
					text: '',
					toolCalls: [{id: 'c1', name: 'bash', arguments: JSON.stringify({command: 'echo rodou-na-pasta-nova'})}],
				};
			}
			return {text: 'pronto', toolCalls: []};
		},
	};
	const adicionadas = await runTurn({
		provider,
		model: 'fake',
		mode: 'build',
		history: [{role: 'user', content: 'roda um comando'}],
		root: morta,
		fallbackRoot: viva,
		onRootChange: root => { trocou = root; },
		signal: new AbortController().signal,
		approve: async () => true,
		onEvent: event => eventos.push(event),
	});
	assert.equal(trocou, viva);
	assert.ok(eventos.some(event => event.type === 'notice' && /não existe mais/.test(event.text)), 'aviso na tela');
	const ferramenta = adicionadas.find(message => message.role === 'tool');
	assert.match(ferramenta?.content ?? '', /rodou-na-pasta-nova/);
	assert.doesNotMatch(ferramenta?.content ?? '', /ENOENT/);
});

test('sessão retomada com pasta morta: aviso, troca de pasta e histórico mantido', async () => {
	const viva = pasta('rune-viva-');
	const morta = join(pasta('rune-pai-'), 'rune-0.2.2');
	const session = newSession(morta);
	saveSession({...session, messages: [{role: 'user', content: 'publica no github'}, {role: 'assistant', content: 'tentando'}]});

	// setSessionCwd refuses a dead folder and keeps history on a live one.
	assert.throws(() => setSessionCwd(session.id, morta), /Essa pasta não existe/);
	const trocada = setSessionCwd(session.id, viva);
	assert.equal(trocada?.cwd, viva);
	assert.equal(trocada?.messages.length, 2);

	// Back to the dead folder for the web flow.
	saveSession({...session, messages: [{role: 'user', content: 'publica no github'}]});
	config.write({...config.read(), provider: 'openai', model: 'gpt-4o', autoApprove: true});
	const provider: Provider = {
		id: 'openai',
		async listModels() { return [{id: 'gpt-4o'}]; },
		async chat(request: ChatRequest) {
			request.onEvent({type: 'text', text: 'terminal de volta'});
			return {text: 'terminal de volta', toolCalls: []};
		},
	};
	const ui = await startWebUi({cwd: viva, token: 'token-workdir', providerOverride: provider, checkUpdateImpl: async () => null});
	const headers = {'x-rune-token': 'token-workdir', 'content-type': 'application/json'};
	const base = ui.url.split('/?')[0] ?? '';
	try {
		const aberta = (await (await fetch(`${base}/api/session?id=${session.id}`, {headers})).json()) as {
			cwdMissing?: boolean; cwdNotice?: string; suggestedCwd?: string; messages: unknown[];
		};
		assert.equal(aberta.cwdMissing, true);
		assert.match(aberta.cwdNotice ?? '', /não existe mais/);
		assert.equal(aberta.suggestedCwd, viva);
		assert.equal(aberta.messages.length, 1);

		// Sending a message recovers on its own: notice in the stream, session
		// folder swapped and persisted, history kept.
		const res = await fetch(`${base}/api/chat`, {
			method: 'POST', headers,
			body: JSON.stringify({sessionId: session.id, message: 'consegue postar agora?'}),
		});
		assert.equal(res.status, 200);
		const stream = await res.text();
		assert.match(stream, /não existe mais/);
		assert.match(stream, /terminal de volta/);
		const salva = loadSession(session.id);
		assert.equal(salva?.cwd, viva);
		assert.match(salva?.messages.map(m => m.content).join('\n') ?? '', /publica no github/);

		// /pasta endpoint: dead folder refused with a clear sentence.
		const recusada = await fetch(`${base}/api/session/cwd`, {
			method: 'POST', headers,
			body: JSON.stringify({id: session.id, cwd: morta}),
		});
		assert.equal(recusada.status, 400);
		assert.match(await recusada.text(), /Essa pasta não existe/);
	} finally {
		await ui.close();
	}
});
