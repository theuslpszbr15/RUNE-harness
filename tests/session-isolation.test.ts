import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {config} from '../src/registry.js';
import {loadSession, newSession, saveSession} from '../src/sessions.js';
import {startWebUi} from '../src/webui.js';
import type {ChatRequest, Provider} from '../src/types.js';

process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-isolation-home-'));
process.env['RUNE_NO_UPDATE_CHECK'] = '1';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('isolamento: duas sessões simultâneas com streams entrelaçados, zero vazamento', async () => {
	const root = mkdtempSync(join(tmpdir(), 'rune-isolation-proj-'));
	config.write({...config.read(), provider: 'openai', model: 'gpt-4o', autoApprove: false});
	const a = newSession(root);
	const b = newSession(root);
	saveSession(a);
	saveSession(b);

	// Each answer streams slowly in tagged chunks, interleaved by the timers.
	const provider: Provider = {
		id: 'openai',
		async listModels() { return [{id: 'gpt-4o'}]; },
		async chat(request: ChatRequest) {
			const last = [...request.messages].reverse().find(m => m.role === 'user')?.content ?? '';
			const tag = last.includes('ALFA') ? 'ALFA' : 'BETA';
			for (let i = 1; i <= 4; i += 1) {
				if (request.signal.aborted) throw new Error('abortado');
				request.onEvent({type: 'text', text: `${tag}-${i} `});
				await sleep(tag === 'ALFA' ? 45 : 30);
			}
			return {text: `${tag}-1 ${tag}-2 ${tag}-3 ${tag}-4`, toolCalls: []};
		},
	};
	const ui = await startWebUi({cwd: root, token: 'token-isolation', providerOverride: provider, checkUpdateImpl: async () => null});
	const headers = {'x-rune-token': 'token-isolation', 'content-type': 'application/json'};
	const base = ui.url.split('/?')[0] ?? '';
	const post = (sessionId: string, message: string) =>
		fetch(`${base}/api/chat`, {method: 'POST', headers, body: JSON.stringify({sessionId, message})});
	try {
		const [resA, resB] = await Promise.all([post(a.id, 'pergunta ALFA'), post(b.id, 'pergunta BETA')]);
		assert.equal(resA.status, 200, 'sessão A não pode ser bloqueada pela B');
		assert.equal(resB.status, 200, 'sessão B não pode ser bloqueada pela A');
		const [textA, textB] = await Promise.all([resA.text(), resB.text()]);
		assert.match(textA, /ALFA-4/);
		assert.doesNotMatch(textA, /BETA/, 'resposta do chat B vazou pro A');
		assert.match(textB, /BETA-4/);
		assert.doesNotMatch(textB, /ALFA/, 'resposta do chat A vazou pro B');
		// Saved histories stay in their own sessions too.
		assert.match(loadSession(a.id)?.messages.map(m => m.content).join('\n') ?? '', /ALFA-4/);
		assert.doesNotMatch(loadSession(a.id)?.messages.map(m => m.content).join('\n') ?? '', /BETA/);
		assert.match(loadSession(b.id)?.messages.map(m => m.content).join('\n') ?? '', /BETA-4/);
		assert.doesNotMatch(loadSession(b.id)?.messages.map(m => m.content).join('\n') ?? '', /ALFA/);
	} finally {
		await ui.close();
	}
});

test('isolamento: mesma sessão ocupada dá 409, outra sessão anda; abort é só daquela sessão', async () => {
	const root = mkdtempSync(join(tmpdir(), 'rune-isolation-proj-'));
	config.write({...config.read(), provider: 'openai', model: 'gpt-4o', autoApprove: false});
	const a = newSession(root);
	const b = newSession(root);
	saveSession(a);
	saveSession(b);
	const provider: Provider = {
		id: 'openai',
		async listModels() { return [{id: 'gpt-4o'}]; },
		async chat(request: ChatRequest) {
			const last = [...request.messages].reverse().find(m => m.role === 'user')?.content ?? '';
			if (last.includes('LENTO')) {
				for (let i = 0; i < 40 && !request.signal.aborted; i += 1) await sleep(50);
				if (request.signal.aborted) throw new Error('abortado');
				return {text: 'lento terminou', toolCalls: []};
			}
			request.onEvent({type: 'text', text: 'resposta rápida B'});
			return {text: 'resposta rápida B', toolCalls: []};
		},
	};
	const ui = await startWebUi({cwd: root, token: 'token-isolation', providerOverride: provider, checkUpdateImpl: async () => null});
	const headers = {'x-rune-token': 'token-isolation', 'content-type': 'application/json'};
	const base = ui.url.split('/?')[0] ?? '';
	const post = (sessionId: string, message: string) =>
		fetch(`${base}/api/chat`, {method: 'POST', headers, body: JSON.stringify({sessionId, message})});
	try {
		const slowA = post(a.id, 'LENTO na A');
		for (let i = 0; i < 100; i += 1) {
			const st = (await (await fetch(`${base}/api/state`, {headers})).json()) as {busySessions: string[]};
			if (st.busySessions.includes(a.id)) break;
			await sleep(50);
		}
		// Same session again: refused. Other session: runs fine meanwhile.
		const dup = await post(a.id, 'outra na A');
		assert.equal(dup.status, 409);
		assert.match(await dup.text(), /Esta conversa já está respondendo/);
		const resB = await post(b.id, 'rápida na B');
		assert.equal(resB.status, 200);
		assert.match(await resB.text(), /resposta rápida B/);
		// State advertises which session is working (sidebar dot).
		const state = (await (await fetch(`${base}/api/state`, {headers})).json()) as {busySessions: string[]};
		assert.deepEqual(state.busySessions, [a.id]);
		// Aborting B (idle) must not kill A; aborting A ends only A.
		await fetch(`${base}/api/abort`, {method: 'POST', headers, body: JSON.stringify({sessionId: b.id})});
		const state2 = (await (await fetch(`${base}/api/state`, {headers})).json()) as {busySessions: string[]};
		assert.deepEqual(state2.busySessions, [a.id], 'abort da B matou a A');
		await fetch(`${base}/api/abort`, {method: 'POST', headers, body: JSON.stringify({sessionId: a.id})});
		const slowRes = await slowA;
		assert.equal(slowRes.status, 200);
		await slowRes.text();
		const state3 = (await (await fetch(`${base}/api/state`, {headers})).json()) as {busySessions: string[]};
		assert.deepEqual(state3.busySessions, []);
	} finally {
		await ui.close();
	}
});

test('página: stream usa aborter por sessão, sem variável não declarada (strict)', async () => {
	const {PAGE_HTML} = await import('../src/webpage.js');
	assert.doesNotMatch(PAGE_HTML, /\baborter\s*=/);
	assert.match(PAGE_HTML, /aborters\[sid\|\|'new'\]=controller/);
	// Every inline script must at least parse.
	for (const match of PAGE_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
		assert.doesNotThrow(() => new Function(match[1]));
	}
});
