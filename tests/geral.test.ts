import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import React from 'react';
import {render} from 'ink-testing-library';
import {runTurn, systemPrompt} from '../src/agent.js';
import {readMemory, remember} from '../src/memory.js';
import {listSessions, loadSession, newSession, renameSession, saveSession, sessionMatches} from '../src/sessions.js';
import {findTool} from '../src/tools.js';
import {expandMentions} from '../src/files.js';
import {themeById} from '../src/themes.js';
import {StatusLine} from '../src/ui/Chrome.js';
import {PAGE_HTML} from '../src/webpage.js';
import {config} from '../src/registry.js';
import {startWebUi} from '../src/webui.js';
import type {Provider} from '../src/types.js';

process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-geral-home-'));
process.env['RUNE_NO_UPDATE_CHECK'] = '1';

function projeto(): string {
	const root = mkdtempSync(join(tmpdir(), 'rune-geral-proj-'));
	mkdirSync(join(root, 'src'));
	writeFileSync(join(root, 'src', 'app.test.ts'), 'export const x = 1;\n');
	writeFileSync(join(root, 'src', 'app.ts'), 'export const y = 2;\n');
	return root;
}

test('geral: memoria guarda, le e entra no prompt do sistema', () => {
	remember('o Matheus prefere respostas curtas');
	assert.match(readMemory(), /respostas curtas/);
	assert.match(systemPrompt('build', projeto()), /respostas curtas/);
	assert.throws(() => remember('   '), /remember/);
});

test('geral: renomear sessao vence o titulo automatico e busca acha no conteudo', () => {
	const session = newSession('/tmp');
	saveSession({...session, messages: [{role: 'user', content: 'primeira pergunta sobre abacaxi'}]});
	const renamed = renameSession(session.id, 'Meu título');
	assert.equal(renamed?.title, 'Meu título');
	saveSession({...loadSession(session.id)!, messages: [...loadSession(session.id)!.messages, {role: 'assistant', content: 'resposta'}]});
	assert.equal(loadSession(session.id)?.title, 'Meu título');
	assert.equal(sessionMatches(loadSession(session.id)!, 'abacaxi'), true);
	assert.equal(sessionMatches(loadSession(session.id)!, 'banana'), false);
	assert.ok(listSessions().some(item => item.id === session.id));
});

test('geral: find_files acha por glob e search_files aceita regex', async () => {
	const root = projeto();
	const signal = new AbortController().signal;
	assert.match(await findTool('find_files')!.run({pattern: '*.test.ts'}, root, signal), /app\.test\.ts/);
	assert.match(await findTool('find_files')!.run({pattern: 'src/**/*.ts'}, root, signal), /app\.ts/);
	assert.match(await findTool('search_files')!.run({query: 'const [xy] =', regex: true}, root, signal), /app\.ts/);
	await assert.rejects(findTool('search_files')!.run({query: '[', regex: true}, root, signal), /Regex inválida/);
});

test('geral: agente tenta de novo em falha passageira do provedor', async () => {
	let calls = 0;
	const events: string[] = [];
	const provider: Provider = {
		id: 'fake',
		async chat({onEvent}) {
			calls += 1;
			if (calls === 1) throw new Error('503 Service Unavailable');
			onEvent({type: 'text', text: 'voltei'});
			return {text: 'voltei', toolCalls: []};
		},
		async listModels() {
			return [];
		},
	};
	const added = await runTurn({
		provider, model: 'm', mode: 'build', root: projeto(),
		history: [{role: 'user', content: 'oi'}],
		signal: new AbortController().signal,
		approve: async () => true,
		onEvent: event => events.push(event.type),
	});
	assert.equal(calls, 2);
	assert.ok(events.includes('retry'));
	assert.equal(added.at(-1)?.content, 'voltei');
});

test('geral: pagina web tem pensando, gerando, olho seguindo mouse e slash', () => {
	assert.match(PAGE_HTML, /setPhase\('Pensando…',thread\)/);
	assert.match(PAGE_HTML, /Gerando a resposta/);
	assert.match(PAGE_HTML, /Trabalhando: /);
	assert.match(PAGE_HTML, /Esperando tua aprovação/);
	assert.match(PAGE_HTML, /--eye-x/);
	assert.match(PAGE_HTML, /pointermove/);
	assert.match(PAGE_HTML, /runSlash/);
	assert.match(PAGE_HTML, /na fila/);
	assert.doesNotMatch(PAGE_HTML, /@keyframes blink/);
	// The inline script must parse as-is: a bad escape in the template
	// literal once killed the whole page silently.
	const scripts = [...PAGE_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1] ?? '');
	assert.ok(scripts.length >= 2);
	for (const script of scripts) assert.doesNotThrow(() => new Function(script));
});

test('geral: StatusLine da TUI mostra a fase', () => {
	for (const [phase, label] of [['pensando', 'pensando'], ['gerando', 'gerando a resposta'], ['aprovacao', 'esperando tua aprovação']] as const) {
		const app = render(React.createElement(StatusLine, {theme: themeById('rune'), since: Date.now(), thinking: '', tool: undefined, phase}));
		assert.match(app.lastFrame() ?? '', new RegExp(label));
		app.unmount();
	}
});

test('geral: web renomeia, exporta, desfaz, compacta e lista arquivos', async () => {
	const root = projeto();
	config.write({...config.read(), provider: 'beavernet', model: 'blue/DeepSeek-V4.1-Flash'});
	let step = 0;
	const provider: Provider = {
		id: 'fake',
		async chat({onEvent}) {
			step += 1;
			if (step === 1) {
				return {text: '', toolCalls: [{id: 'c1', name: 'write_file', arguments: JSON.stringify({path: 'novo.txt', content: 'oi'})}]};
			}
			onEvent({type: 'text', text: step === 2 ? 'criei' : 'resumo curto'});
			return {text: step === 2 ? 'criei' : 'resumo curto', toolCalls: []};
		},
		async listModels() {
			return [];
		},
	};
	const ui = await startWebUi({cwd: root, token: 'token-geral', providerOverride: provider, checkUpdateImpl: async () => null});
	const base = ui.url.split('/?')[0] ?? '';
	const auth = {'x-rune-token': 'token-geral', 'content-type': 'application/json'};
	try {
		const files = (await (await fetch(`${base}/api/files?q=app`, {headers: auth})).json()) as {files: string[]};
		assert.ok(files.files.some(file => file.includes('app.ts')));

		const chat = await fetch(`${base}/api/chat`, {method: 'POST', headers: auth, body: JSON.stringify({message: 'cria novo.txt'})});
		let chatText = '';
		const reader = chat.body!.getReader();
		const decoder = new TextDecoder();
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) break;
			chatText += decoder.decode(chunk.value, {stream: true});
			const approval = /"type":"approval","id":"([^"]+)"/.exec(chatText);
			if (approval && !chatText.includes('"approved"')) {
				chatText += '"approved"';
				await fetch(`${base}/api/approve`, {method: 'POST', headers: auth, body: JSON.stringify({id: approval[1], decision: 'allow'})});
			}
		}
		const sessionId = /"type":"session","id":"([^"]+)"/.exec(chatText)?.[1] ?? '';
		assert.ok(sessionId);
		assert.equal(existsSync(join(root, 'novo.txt')), true);

		const renamed = (await (await fetch(`${base}/api/session/rename`, {method: 'POST', headers: auth, body: JSON.stringify({id: sessionId, title: 'Título novo'})})).json()) as {title: string};
		assert.equal(renamed.title, 'Título novo');

		const exported = (await (await fetch(`${base}/api/session/export`, {method: 'POST', headers: auth, body: JSON.stringify({id: sessionId})})).json()) as {markdown: string};
		assert.match(exported.markdown, /Título novo/);

		const undone = (await (await fetch(`${base}/api/undo`, {method: 'POST', headers: auth, body: JSON.stringify({sessionId})})).json()) as {restored: number; prompt: string};
		assert.equal(undone.restored, 1);
		assert.equal(existsSync(join(root, 'novo.txt')), false);

		// Compact needs at least two messages: ask once more, then compact.
		await fetch(`${base}/api/chat`, {method: 'POST', headers: auth, body: JSON.stringify({sessionId, message: 'oi de novo'})});
		const compacted = (await (await fetch(`${base}/api/compact`, {method: 'POST', headers: auth, body: JSON.stringify({sessionId})})).json()) as {ok: boolean};
		assert.equal(compacted.ok, true);

		const remembered = (await (await fetch(`${base}/api/remember`, {method: 'POST', headers: auth, body: JSON.stringify({text: 'nota da web'})})).json()) as {saved: string};
		assert.equal(remembered.saved, 'nota da web');
		assert.match(readFileSync(join(process.env['RUNE_HOME'] ?? '', 'memory.md'), 'utf8'), /nota da web/);
	} finally {
		await ui.close();
	}
});

test('geral: @.env nao anexa segredo e diff de sobrescrita mostra o que some', () => {
	const root = projeto();
	writeFileSync(join(root, '.env'), 'CHAVE=segredo');
	const expanded = expandMentions('olha @.env e @src/app.ts', root);
	assert.doesNotMatch(expanded.prompt, /segredo/);
	assert.match(expanded.prompt, /app\.ts/);
	writeFileSync(join(root, 'velho.txt'), 'linha antiga importante\noutra\n');
	const resumo = findTool('write_file')!.summarize({path: 'velho.txt', content: 'novo\n'}, root);
	assert.match(resumo, /sobrescreve/);
	assert.match(resumo, /- linha antiga importante/);
});
