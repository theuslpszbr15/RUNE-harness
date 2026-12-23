import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {runTurn} from '../src/agent.js';
import {buildExtraTools, closeMcp} from '../src/extras.js';
import {config} from '../src/registry.js';
import {loadSession} from '../src/sessions.js';
import {startWebUi} from '../src/webui.js';
import type {ChatRequest, Provider} from '../src/types.js';

process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-integracao-home-'));
process.env['RUNE_NO_UPDATE_CHECK'] = '1';

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

function projeto(): string {
	return mkdtempSync(join(tmpdir(), 'rune-integracao-proj-'));
}

test('integracao: agente usa todo e subagente de verdade, com aprovacao do pai', async () => {
	const root = projeto();
	let calls = 0;
	const approvals: string[] = [];
	const provider: Provider = {
		id: 'fake',
		async listModels() { return [{id: 'fake-1'}]; },
		async chat(request: ChatRequest) {
			calls += 1;
			const last = request.messages[request.messages.length - 1];
			if (last?.role === 'user' && String(last.content).includes('subtarefa')) {
				return {text: 'resultado da subtarefa', toolCalls: [], usage: {input: 3, output: 2}};
			}
			if (calls === 1) {
				return {text: '', toolCalls: [{id: 'c1', name: 'todo', arguments: JSON.stringify({action: 'add', text: 'fazer a subtarefa', status: 'in_progress'})}]};
			}
			if (calls === 2) {
				return {text: '', toolCalls: [{id: 'c2', name: 'subagent', arguments: JSON.stringify({task: 'subtarefa: resume algo'})}]};
			}
			const toolText = request.messages.filter(m => m.role === 'tool').map(m => m.content).join('\n');
			assert.match(toolText, /resultado da subtarefa/);
			return {text: 'pronto', toolCalls: [], usage: {input: 5, output: 2}};
		},
	};
	const approve = async (request: {name: string; summary: string}) => {
		approvals.push(request.name);
		return true;
	};
	const events: string[] = [];
	const extras = await buildExtraTools({
		sessionId: 'sessao-integracao', provider, model: 'fake-1', mode: 'build', root,
		signal: new AbortController().signal, approve,
		onEvent: event => events.push(event.type),
	});
	try {
		const added = await runTurn({
			provider, model: 'fake-1', mode: 'build', root,
			history: [{role: 'user', content: 'faz aí'}],
			signal: new AbortController().signal, approve,
			extraTools: extras.tools,
			onEvent: event => events.push(event.type),
		});
		assert.equal(added[added.length - 1]?.content, 'pronto');
		assert.match(extras.todo.render(), /fazer a subtarefa/);
		assert.ok(events.includes('todo'));
	} finally {
		await closeMcp();
	}
});

test('integracao web: imagem vai pro modelo com visao, custo aparece, sessao nao guarda base64', async () => {
	const root = projeto();
	config.write({...config.read(), provider: 'openai', model: 'gpt-4o'});
	let seenImages = 0;
	const provider: Provider = {
		id: 'openai',
		async listModels() { return [{id: 'gpt-4o'}]; },
		async chat(request: ChatRequest) {
			seenImages = request.messages.flatMap(m => m.images ?? []).filter(img => img.base64).length;
			request.onEvent({type: 'thinking', text: 'olhando a imagem'});
			request.onEvent({type: 'text', text: 'um pixel'});
			return {text: 'um pixel', toolCalls: [], usage: {input: 1000, output: 100}};
		},
	};
	const ui = await startWebUi({cwd: root, token: 'token-integracao', providerOverride: provider, checkUpdateImpl: async () => null});
	try {
		const base = ui.url.split('/?')[0] ?? '';
		const res = await fetch(`${base}/api/chat`, {
			method: 'POST',
			headers: {'x-rune-token': 'token-integracao', 'content-type': 'application/json'},
			body: JSON.stringify({message: 'o que é isso?', images: [{name: 'foto.png', mime: 'image/png', base64: PNG_1PX}]}),
		});
		const text = await res.text();
		assert.equal(seenImages, 1);
		assert.match(text, /US\$/);
		const sessionId = /"type":"session","id":"([^"]+)"/.exec(text)?.[1] ?? '';
		const saved = loadSession(sessionId);
		assert.equal(saved?.messages[0]?.images?.[0]?.base64, '');
		assert.equal(saved?.messages.find(m => m.role === 'assistant')?.reasoning, 'olhando a imagem');
	} finally {
		await ui.close();
	}
});

test('integracao web: DeepSeek V4.1 do BeaverNet recebe a imagem direto (tem visao)', async () => {
	const root = projeto();
	config.write({...config.read(), provider: 'beavernet', model: 'blue/DeepSeek-V4.1-Flash'});
	let seenImages = 0;
	const provider: Provider = {
		id: 'beavernet',
		async listModels() { return [{id: 'blue/DeepSeek-V4.1-Flash', vision: true}]; },
		async chat(request: ChatRequest) {
			seenImages = request.messages.flatMap(m => m.images ?? []).filter(img => img.base64).length;
			request.onEvent({type: 'text', text: 'circulo vermelho'});
			return {text: 'circulo vermelho', toolCalls: []};
		},
	};
	const ui = await startWebUi({cwd: root, token: 'token-integracao', providerOverride: provider, checkUpdateImpl: async () => null});
	try {
		const base = ui.url.split('/?')[0] ?? '';
		const res = await fetch(`${base}/api/chat`, {
			method: 'POST',
			headers: {'x-rune-token': 'token-integracao', 'content-type': 'application/json'},
			body: JSON.stringify({message: 'olha', images: [{name: 'foto.png', mime: 'image/png', base64: PNG_1PX}]}),
		});
		assert.equal(res.status, 200);
		assert.match(await res.text(), /circulo vermelho/);
		assert.equal(seenImages, 1);
	} finally {
		await ui.close();
	}
});

test('integracao web: modelo sem visao entende a imagem pela descricao grátis', async () => {
	const root = projeto();
	config.write({...config.read(), provider: 'deepseek', model: 'deepseek-chat'});
	let seenText = '';
	const provider: Provider = {
		id: 'deepseek',
		async listModels() { return [{id: 'deepseek-chat'}]; },
		async chat(request: ChatRequest) {
			seenText = request.messages.map(m => m.content).join('\n');
			request.onEvent({type: 'text', text: 'entendi a imagem'});
			return {text: 'entendi a imagem', toolCalls: []};
		},
	};
	const ui = await startWebUi({
		cwd: root, token: 'token-integracao', providerOverride: provider, checkUpdateImpl: async () => null,
		describeImages: async () => 'circulo vermelho com texto RUNE TESTE 42',
	});
	try {
		const base = ui.url.split('/?')[0] ?? '';
		const res = await fetch(`${base}/api/chat`, {
			method: 'POST',
			headers: {'x-rune-token': 'token-integracao', 'content-type': 'application/json'},
			body: JSON.stringify({message: 'olha', images: [{name: 'foto.png', mime: 'image/png', base64: PNG_1PX}]}),
		});
		assert.equal(res.status, 200);
		const text = await res.text();
		assert.match(text, /BeaverNet grátis/);
		assert.match(text, /entendi a imagem/);
		assert.match(seenText, /RUNE TESTE 42/);
	} finally {
		await ui.close();
	}
});

test('integracao web: undo persistente restaura depois de reiniciar o servidor', async () => {
	const root = projeto();
	writeFileSync(join(root, 'a.txt'), 'antes\n');
	config.write({...config.read(), provider: 'openai', model: 'gpt-4o'});
	let step = 0;
	const provider: Provider = {
		id: 'openai',
		async listModels() { return [{id: 'gpt-4o'}]; },
		async chat() {
			step += 1;
			if (step === 1) {
				return {text: '', toolCalls: [{id: 'c1', name: 'write_file', arguments: JSON.stringify({path: 'a.txt', content: 'depois\n'})}]};
			}
			return {text: 'gravado', toolCalls: []};
		},
	};
	const headers = {'x-rune-token': 'token-integracao', 'content-type': 'application/json'};
	let sessionId = '';
	const ui = await startWebUi({cwd: root, token: 'token-integracao', providerOverride: provider, checkUpdateImpl: async () => null});
	try {
		const base = ui.url.split('/?')[0] ?? '';
		const res = await fetch(`${base}/api/chat`, {
			method: 'POST', headers, body: JSON.stringify({message: 'muda o a.txt'}),
		});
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
				if (event['type'] === 'session') sessionId = String(event['id']);
				if (event['type'] === 'approval') {
					await fetch(`${base}/api/approve`, {
						method: 'POST', headers,
						body: JSON.stringify({id: event['id'], decision: 'allow'}),
					});
				}
			}
		}
	} finally {
		await ui.close();
	}
	assert.ok(sessionId);
	assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'depois\n');
	// Server restarted: the checkpoint on disk still undoes the turn.
	const ui2 = await startWebUi({cwd: root, token: 'token-integracao', providerOverride: provider, checkUpdateImpl: async () => null});
	try {
		const base = ui2.url.split('/?')[0] ?? '';
		const res = await fetch(`${base}/api/undo`, {
			method: 'POST', headers, body: JSON.stringify({sessionId}),
		});
		assert.equal(res.status, 200);
		assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'antes\n');
	} finally {
		await ui2.close();
	}
});
