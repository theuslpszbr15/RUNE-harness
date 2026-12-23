import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {runTurn, type AgentEvent} from '../src/agent.ts';
import {visionOf} from '../src/providers/openai.ts';
import {supportsVision, validateImage, visionFallbackMessage} from '../src/vision.ts';

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const image = () => validateImage({name: 'print.png', mime: 'image/png', data: png()});

test('visão: DeepSeek V4.1 Flash do BeaverNet enxerga (provado com imagem real)', () => {
	assert.equal(supportsVision('blue/DeepSeek-V4.1-Flash'), true);
	assert.equal(supportsVision('deepseek-v4.1-flash'), true);
	assert.equal(supportsVision('deepseek-chat'), false);
	assert.match(visionFallbackMessage('deepseek-chat'), /descreve a imagem pelo BeaverNet grátis/);
});

test('visão: catálogo do provedor declara capabilities.vision e isso é lido', () => {
	assert.equal(visionOf({id: 'x', capabilities: {vision: 'verified'}}), true);
	assert.equal(visionOf({id: 'x', capabilities: {vision: 'no'}}), false);
	assert.equal(visionOf({id: 'x'}), undefined);
	assert.equal(supportsVision('modelo-x', {modelInfo: {id: 'modelo-x', vision: true}}), true);
});

test('imagem em modelo só-texto: descreve pelo fallback e o modelo recebe a descrição', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'rune-vision-fb-'));
	try {
		const events: AgentEvent[] = [];
		let seenByModel = '';
		const provider = {
			id: 'deepseek',
			async chat(request: {messages: Array<{role: string; content: string; images?: unknown[]}>}) {
				seenByModel = request.messages.map(m => m.content).join('\n');
				assert.equal(request.messages.some(m => m.images?.length), false, 'imagem crua não vai pro modelo só-texto');
				return {text: 'É um círculo vermelho com RUNE TESTE 42.', toolCalls: []};
			},
			async listModels() { return []; },
		};
		const added = await runTurn({
			provider: provider as never,
			model: 'deepseek-chat',
			mode: 'build',
			history: [{role: 'user', content: 'o que tem nesta imagem?', images: [image()]}],
			root: dir,
			signal: new AbortController().signal,
			approve: async () => true,
			onEvent: event => events.push(event),
			describeImages: async () => 'círculo vermelho, texto "RUNE TESTE 42"',
		});
		assert.match(seenByModel, /Descrição da imagem anexada/);
		assert.match(seenByModel, /RUNE TESTE 42/);
		assert.equal(events.some(e => e.type === 'notice' && /BeaverNet grátis/.test(e.text)), true);
		assert.match(added.at(-1)?.content ?? '', /círculo vermelho/);
	} finally {
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('imagem em modelo só-texto com fallback falhando: erro claro com caminho, sem beco', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'rune-vision-fb-'));
	try {
		await assert.rejects(
			runTurn({
				provider: {id: 'deepseek', chat: async () => ({text: 'x', toolCalls: []}), listModels: async () => []} as never,
				model: 'deepseek-chat',
				mode: 'build',
				history: [{role: 'user', content: 'olha isso', images: [image()]}],
				root: dir,
				signal: new AbortController().signal,
				approve: async () => true,
				onEvent: () => undefined,
				describeImages: async () => { throw new Error('fila cheia'); },
			}),
			/descrição grátis pelo BeaverNet falhou \(fila cheia\).*\/models/s,
		);
	} finally {
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('resposta cortada no limite continua automaticamente e chega inteira', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'rune-trunc-'));
	try {
		const events: AgentEvent[] = [];
		let calls = 0;
		const provider = {
			id: 'beavernet',
			async chat(request: {messages: Array<{role: string; content: string}>; onEvent: (e: {type: string; text: string}) => void}) {
				calls += 1;
				if (calls === 1) {
					request.onEvent({type: 'text', text: 'começo da resposta longa porque a `rune-0.'});
					return {text: 'começo da resposta longa porque a `rune-0.', toolCalls: [], finishReason: 'length', usage: {input: 10, output: 512}};
				}
				assert.match(request.messages.at(-1)?.content ?? '', /Continua exatamente de onde parou/);
				request.onEvent({type: 'text', text: '6.0` já corrige isso. FIM.'});
				return {text: '6.0` já corrige isso. FIM.', toolCalls: [], finishReason: 'stop', usage: {input: 20, output: 30}};
			},
			async listModels() { return []; },
		};
		const added = await runTurn({
			provider: provider as never, model: 'blue/DeepSeek-V4.1-Flash', mode: 'plan',
			history: [{role: 'user', content: 'explica longo'}], root: dir,
			signal: new AbortController().signal, approve: async () => true,
			onEvent: event => events.push(event),
		});
		assert.equal(calls, 2);
		assert.match(added.at(-1)?.content ?? '', /rune-0\.6\.0` já corrige isso\. FIM\./);
		assert.equal(events.some(e => e.type === 'notice' && /continuando automaticamente/.test(e.text)), true);
	} finally {
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('presets grátis novos têm cadastro, limite e aviso; antigos corrigidos', async () => {
	const {PRESETS} = await import('../src/registry.js');
	const byId = new Map(PRESETS.map(p => [p.id, p]));
	for (const id of ['inferaft', 'munito', 'orcarouter', 'vaaya', 'beavernet', 'groq', 'openrouter', 'gemini', 'nvidia', 'zai', 'sambanova']) {
		const spec = byId.get(id);
		assert.ok(spec, id);
		assert.match(spec?.signupUrl ?? '', /^https:\/\//, id);
		assert.match(spec?.freeNote ?? '', /terceiro|Google pode usar/, id);
		assert.ok(spec?.defaultModel, id);
	}
	assert.equal(byId.get('inferaft')?.baseUrl, 'https://inferaft.com/v1');
	assert.equal(byId.get('vaaya')?.baseUrl, 'https://vaaya.ai/api/llm/v1');
	assert.equal(byId.get('munito')?.baseUrl, 'https://api.munito.ai/inference/v1');
	assert.equal(byId.get('munito')?.defaultModel, 'deepseek-ai/deepseek-v4.1-flash-1214');
	assert.equal(byId.get('zai')?.defaultModel, 'glm-4.7-flash');
});
