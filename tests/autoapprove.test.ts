import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {config} from '../src/registry.js';
import {startWebUi, type WebUi} from '../src/webui.js';
import {PAGE_HTML} from '../src/webpage.js';
import type {Provider} from '../src/types.js';

process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-auto-home-'));
process.env['RUNE_NO_UPDATE_CHECK'] = '1';

const auth = {'x-rune-token': 'token-de-teste', 'content-type': 'application/json'};

async function comUi<T>(cwd: string, provider: Provider, run: (base: string) => Promise<T>): Promise<T> {
	const ui: WebUi = await startWebUi({cwd, token: 'token-de-teste', providerOverride: provider, checkUpdateImpl: async () => null});
	try {
		return await run(ui.url.split('/?')[0] ?? '');
	} finally {
		await ui.close();
	}
}

/** Fake model: write inside, bash, read a secret, read outside, confirmable danger, blocked. */
function roteiro(fora: string): Provider {
	const calls = [
		{id: '1', name: 'write_file', arguments: JSON.stringify({path: 'ola.txt', content: 'oi\n'})},
		{id: '2', name: 'bash', arguments: JSON.stringify({command: 'cat ola.txt'})},
		{id: '3', name: 'read_file', arguments: JSON.stringify({path: '.env'})},
		{id: '4', name: 'read_file', arguments: JSON.stringify({path: fora})},
		{id: '5', name: 'bash', arguments: JSON.stringify({command: 'git push --force'})},
		{id: '6', name: 'bash', arguments: JSON.stringify({command: 'rm -rf /'})},
	];
	let step = 0;
	return {
		id: 'fake',
		async listModels() {
			return [{id: 'modelo-fake'}];
		},
		async chat() {
			const call = calls[step];
			step += 1;
			if (call) return {text: '', toolCalls: [call]};
			return {text: 'pronto', toolCalls: []};
		},
	} as unknown as Provider;
}

async function conversa(base: string, aprovar: boolean): Promise<Record<string, unknown>[]> {
	const res = await fetch(`${base}/api/chat`, {
		method: 'POST',
		headers: auth,
		body: JSON.stringify({message: 'faz tudo'}),
	});
	assert.equal(res.status, 200);
	const events: Record<string, unknown>[] = [];
	const reader = res.body!.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	for (;;) {
		const {done, value} = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, {stream: true});
		const parts = buffer.split('\n\n');
		buffer = parts.pop() ?? '';
		for (const part of parts) {
			if (!part.startsWith('data: ')) continue;
			const event = JSON.parse(part.slice(6)) as Record<string, unknown>;
			events.push(event);
			if (event['type'] === 'approval') {
				await fetch(`${base}/api/approve`, {
					method: 'POST',
					headers: auth,
					body: JSON.stringify({id: event['id'], decision: aprovar ? 'allow' : 'deny'}),
				});
			}
		}
	}
	return events;
}

function projetoComSegredo(): {root: string; fora: string} {
	const root = mkdtempSync(join(tmpdir(), 'rune-auto-proj-'));
	writeFileSync(join(root, '.env'), 'SEGREDO=falso-de-teste\n');
	const fora = join(mkdtempSync(join(tmpdir(), 'rune-auto-fora-')), 'fora.txt');
	writeFileSync(fora, 'conteudo de fora\n');
	return {root, fora};
}

test('autoaprovar: pagina tem interruptor visivel, aviso e /auto', () => {
	assert.match(PAGE_HTML, /id="autochip"/);
	assert.match(PAGE_HTML, /Autoaprovar ligado/);
	// Sem faixa laranja enorme: o estado e so o interruptor ligado no composer.
	assert.doesNotMatch(PAGE_HTML, /autobar/);
	assert.match(PAGE_HTML, /Só comando bloqueado de vez não roda/);
	assert.match(PAGE_HTML, /'\/auto'/);
	assert.match(PAGE_HTML, /aria-pressed/);
	// Anti-slop pass: no beam/metal/gooey/magnetic decoration left running.
	assert.doesNotMatch(PAGE_HTML, /\.composer::before/); // beam removido de vez (animacao morta)
	assert.doesNotMatch(PAGE_HTML, /magnetic/);
});

test('autoaprovar ligado: aprova tudo sem perguntar, bloqueado continua sem rodar', async () => {
	const {root, fora} = projetoComSegredo();
	config.write({...config.read(), provider: 'beavernet', model: 'modelo-fake', mode: 'build', autoApprove: true});
	await comUi(root, roteiro(fora), async base => {
		const state = (await (await fetch(`${base}/api/state`, {headers: auth})).json()) as {config: {autoApprove: boolean}};
		assert.equal(state.config.autoApprove, true);
		const events = await conversa(base, false);
		assert.equal(events.filter(e => e['type'] === 'approval').length, 0, 'nenhuma aprovacao pedida');
		assert.equal(readFileSync(join(root, 'ola.txt'), 'utf8'), 'oi\n', 'write dentro da pasta rodou');
		const tools = events.filter(e => e['type'] === 'tool');
		const bloqueado = tools.find(e => String(e['summary']).includes('rm -rf /'));
		assert.equal(bloqueado?.['status'], 'denied', 'rm -rf / continua bloqueado mesmo com autoaprovar');
		const segredo = tools.filter(e => e['name'] === 'read_file' && e['status'] === 'done');
		assert.equal(segredo.length, 2, 'segredo e fora da pasta foram lidos sem perguntar');
	});
});

test('autoaprovar desligado: volta a perguntar (bash, segredo, fora, perigo)', async () => {
	const {root, fora} = projetoComSegredo();
	config.write({...config.read(), provider: 'beavernet', model: 'modelo-fake', mode: 'build', autoApprove: false});
	await comUi(root, roteiro(fora), async base => {
		const events = await conversa(base, false);
		const pedidos = events.filter(e => e['type'] === 'approval');
		assert.ok(pedidos.length >= 5, `esperava 5+ pedidos, veio ${pedidos.length}`);
		assert.equal(existsSync(join(root, 'ola.txt')), false, 'negado nao escreve');
	});
});

test('autoaprovar: interruptor persiste pela api de config', async () => {
	const {root, fora} = projetoComSegredo();
	config.write({...config.read(), provider: 'beavernet', model: 'modelo-fake', autoApprove: false});
	await comUi(root, roteiro(fora), async base => {
		const res = await fetch(`${base}/api/config`, {
			method: 'POST',
			headers: auth,
			body: JSON.stringify({autoApprove: true}),
		});
		assert.equal(res.status, 200);
		assert.equal(config.read().autoApprove, true);
		await fetch(`${base}/api/config`, {method: 'POST', headers: auth, body: JSON.stringify({autoApprove: false})});
		assert.equal(config.read().autoApprove, false);
	});
});
