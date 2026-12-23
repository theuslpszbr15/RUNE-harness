import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {runTurn} from '../src/agent.js';
import {avaliarComando} from '../src/perigo.js';
import {arquivoSensivel, caminhoFora, findTool, inside, precisaAprovar} from '../src/tools.js';
import {themeById} from '../src/themes.js';
import type {Provider} from '../src/types.js';

function projeto() {
	const root = mkdtempSync(join(tmpdir(), 'rune-proj-'));
	const fora = mkdtempSync(join(tmpdir(), 'rune-fora-'));
	writeFileSync(join(fora, 'segredo.txt'), 'DE FORA');
	writeFileSync(join(root, '.env'), 'CHAVE=falsa');
	writeFileSync(join(root, 'ok.txt'), 'ola');
	symlinkSync(fora, join(root, 'link'));
	return root;
}

test('rune: symlink dentro do projeto nao escapa da pasta', () => {
	const root = projeto();
	assert.throws(() => inside(root, 'link/segredo.txt'), /fora da pasta/);
	assert.throws(() => inside(root, '../etc/passwd'), /fora da pasta/);
	assert.ok(inside(root, 'novo/arquivo.ts').endsWith(join('novo', 'arquivo.ts')));
});

test('rune: arquivo sensivel pede aprovacao e busca pula segredo', async () => {
	const root = projeto();
	assert.equal(arquivoSensivel('.env'), true);
	assert.equal(arquivoSensivel('chave.pem'), true);
	assert.equal(arquivoSensivel('ok.txt'), false);
	const read = findTool('read_file')!;
	assert.equal(precisaAprovar(read, {path: '.env'}), true);
	assert.equal(precisaAprovar(read, {path: 'ok.txt'}), false);
	const busca = await findTool('search_files')!.run({query: 'CHAVE'}, root, new AbortController().signal);
	assert.match(busca, /Nenhum resultado/);
});

test('rune: aprovacao mostra comando inteiro e previa do write', () => {
	const comando = 'echo ' + 'x'.repeat(200);
	assert.equal(findTool('bash')!.summarize({command: comando}), `$ ${comando}`);
	const resumo = findTool('write_file')!.summarize({path: 'a.ts', content: 'linha1\nlinha2'});
	assert.match(resumo, /gravar a\.ts/);
	assert.match(resumo, /\+ linha1/);
});

test('rune: perigo bloqueia apagar raiz e confirma git destrutivo', () => {
	const root = projeto();
	assert.equal(avaliarComando('rm -rf /', root)?.nivel, 'bloqueado');
	assert.equal(avaliarComando('git push --force', root)?.nivel, 'confirmar');
	assert.equal(avaliarComando('npm test', root), undefined);
});

test('rune: comando bloqueado nao roda nem com aprovacao automatica', async () => {
	const root = projeto();
	let chamadas = 0;
	const provider: Provider = {
		id: 'fake',
		async chat() {
			chamadas += 1;
			if (chamadas === 1) {
				return {text: '', toolCalls: [{id: '1', name: 'bash', arguments: JSON.stringify({command: 'rm -rf /'})}]};
			}
			return {text: 'pronto', toolCalls: []};
		},
		async models() { return []; },
	} as unknown as Provider;
	const added = await runTurn({
		provider, model: 'fake', mode: 'build',
		history: [{role: 'user', content: 'apaga tudo'}],
		root, signal: new AbortController().signal,
		approve: async () => true,
		onEvent: () => {},
	});
	assert.match(added.find(m => m.role === 'tool')?.content ?? '', /bloqueado/);
});

test('rune: tema padrao e DeepSeek, azul so nas acoes', () => {
	const tema = themeById('rune');
	assert.equal(tema.primary, '#4d6bfe');
	assert.equal(tema.secondary, '#4d6bfe');
	assert.notEqual(tema.text, '#4d6bfe');
	assert.equal(themeById('deepseek-claro').bg, '#ffffff');
});

import {buildProvider, PRESETS} from '../src/registry.js';

const GRATIS = [
	{id: 'beavernet', baseUrl: 'https://net.beaverai.org/v1', model: 'blue/DeepSeek-V4.1-Flash', env: 'BEAVERNET_API_KEY', limite: /sem conta/},
	{id: 'inferaft', baseUrl: 'https://inferaft.com/v1', model: 'deepseek-v4.1-flash', env: 'INFERAFT_API_KEY', limite: /5M tokens\/dia/},
	{id: 'munito', baseUrl: 'https://api.munito.ai/inference/v1', model: 'deepseek-ai/deepseek-v4.1-flash-1214', env: 'MUNITO_API_KEY', limite: /1M tokens\/dia/},
	{id: 'orcarouter', baseUrl: 'https://api.orcarouter.ai/v1', model: 'deepseek/deepseek-v4.1-flash-1214-free', env: 'ORCAROUTER_API_KEY', limite: /50 req\/dia/},
	{id: 'vaaya', baseUrl: 'https://vaaya.ai/api/llm/v1', model: 'deepseek/deepseek-v4.1-flash:free', env: 'VAAYA_API_KEY', limite: /200 mil tokens\/dia/},
] as const;

test('rune: presets gratis do DeepSeek V4.1 Flash com limite, URL e modelo exatos', () => {
	for (const esperado of GRATIS) {
		const spec = PRESETS.find(item => item.id === esperado.id);
		assert.ok(spec, esperado.id);
		assert.equal(spec.kind, 'openai');
		assert.equal(spec.baseUrl, esperado.baseUrl);
		assert.equal(spec.defaultModel, esperado.model);
		assert.equal(spec.envKey, esperado.env);
		assert.match(spec.label, /grátis/);
		assert.match(spec.label, esperado.limite);
		assert.match(spec.freeNote ?? '', /terceiro.*prompts|prompts/);
		assert.match(spec.freeNote ?? '', /segredo/);
		if (esperado.id === 'beavernet') {
			assert.equal(spec.keyless, true, 'beavernet funciona sem conta/chave');
			assert.equal(spec.optionalKey, true);
		} else {
			assert.equal(spec.keyless, undefined, 'pede a chave do usuario, nenhuma embutida');
		}
	}
});

test('rune: preset gratis conecta com provedor falso na URL certa e com a chave do ambiente', async () => {
	for (const esperado of GRATIS) {
		const spec = PRESETS.find(item => item.id === esperado.id)!;
		process.env[esperado.env] = 'chave-falsa-de-teste';
		try {
			const chamadas: Array<{url: string; init?: RequestInit}> = [];
			const falso = (async (url: string, init?: RequestInit) => {
				chamadas.push({url: String(url), init});
				if (String(url).endsWith('/models')) {
					return new Response(JSON.stringify({data: [{id: esperado.model}]}), {status: 200, headers: {'Content-Type': 'application/json'}});
				}
				return new Response('data: {"choices":[{"delta":{"content":"oi"}}]}\n\ndata: [DONE]\n\n', {status: 200, headers: {'Content-Type': 'text/event-stream'}});
			}) as typeof fetch;
			const provider = buildProvider(spec, falso);
			assert.deepEqual(await provider.listModels(new AbortController().signal), [{id: esperado.model}]);
			const result = await provider.chat({
				model: spec.defaultModel!, messages: [{role: 'user', content: 'oi'}], tools: [],
				signal: new AbortController().signal, onEvent: () => {},
			});
			assert.equal(result.text, 'oi');
			assert.equal(chamadas[0]?.url, `${esperado.baseUrl}/models`);
			assert.equal(chamadas[1]?.url, `${esperado.baseUrl}/chat/completions`);
			const headers = chamadas[1]?.init?.headers as Record<string, string>;
			assert.equal(headers['Authorization'], 'Bearer chave-falsa-de-teste');
			assert.equal(JSON.parse(String(chamadas[1]?.init?.body)).model, esperado.model);
		} finally {
			delete process.env[esperado.env];
		}
	}
});

test('rune: beavernet sem chave usa ferramentas por texto e nao manda tools nativas', async () => {
	const spec = PRESETS.find(item => item.id === 'beavernet')!;
	delete process.env['BEAVERNET_API_KEY'];
	const chamadas: Array<{url: string; init?: RequestInit}> = [];
	const falso = (async (url: string, init?: RequestInit) => {
		chamadas.push({url: String(url), init});
		const body = 'data: {"choices":[{"delta":{"content":"```rune-tool\\n{\\"name\\":\\"list_files\\",\\"arguments\\":{\\"path\\":\\".\\"}}\\n```"}}]}\n\ndata: [DONE]\n\n';
		return new Response(body, {status: 200, headers: {'Content-Type': 'text/event-stream'}});
	}) as typeof fetch;
	const eventos: string[] = [];
	const result = await buildProvider(spec, falso).chat({
		model: spec.defaultModel!,
		messages: [{role: 'user', content: 'lista os arquivos'}],
		tools: [{name: 'list_files', description: 'lista', parameters: {type: 'object', properties: {path: {type: 'string'}}}}],
		signal: new AbortController().signal,
		onEvent: event => { if (event.type === 'text') eventos.push(event.text); },
	});
	const enviado = JSON.parse(String(chamadas[0]?.init?.body)) as {tools?: unknown; stream?: boolean; messages: {role: string; content: string}[]};
	assert.equal(enviado.stream, true);
	assert.equal(enviado.tools, undefined, 'sem chave o beavernet recusa tools nativas (agent_needs_key)');
	assert.match(enviado.messages.at(-1)?.content ?? '', /rune-tool/);
	const headers = chamadas[0]?.init?.headers as Record<string, string>;
	assert.equal(headers['Authorization'], 'Bearer none');
	assert.deepEqual(result.toolCalls, [{id: 'call_1', name: 'list_files', arguments: '{"path":"."}'}]);
	assert.equal(result.text, '');
	assert.deepEqual(eventos, [], 'bloco de ferramenta nao vaza pra tela');
});

test('rune: beavernet com chave bn- usa tools nativas', async () => {
	const spec = PRESETS.find(item => item.id === 'beavernet')!;
	process.env['BEAVERNET_API_KEY'] = 'bn-chave-falsa-de-teste';
	try {
		let corpo: {tools?: unknown} = {};
		const falso = (async (_url: string, init?: RequestInit) => {
			corpo = JSON.parse(String(init?.body)) as {tools?: unknown};
			return new Response('data: {"choices":[{"delta":{"content":"oi"}}]}\n\ndata: [DONE]\n\n', {status: 200, headers: {'Content-Type': 'text/event-stream'}});
		}) as typeof fetch;
		await buildProvider(spec, falso).chat({
			model: spec.defaultModel!, messages: [{role: 'user', content: 'oi'}],
			tools: [{name: 'list_files', description: 'lista', parameters: {type: 'object', properties: {}}}],
			signal: new AbortController().signal, onEvent: () => {},
		});
		assert.ok(Array.isArray(corpo.tools), 'com chave as tools nativas vao');
	} finally {
		delete process.env['BEAVERNET_API_KEY'];
	}
});

test('rune: aviso de formato bn- nao barra o modo sem chave', async () => {
	const {keyWarning} = await import('../src/registry.js');
	const spec = PRESETS.find(item => item.id === 'beavernet')!;
	assert.equal(keyWarning(spec, 'none'), undefined);
	assert.equal(keyWarning(spec, ''), undefined);
	assert.equal(keyWarning(spec, 'bn-abc'), undefined);
	assert.match(keyWarning(spec, 'sk-errada') ?? '', /bn-/);
});

test('rune: chamada DSML do modelo tambem vira ferramenta no modo sem chave', async () => {
	const {parseTextToolCalls} = await import('../src/providers/openai.js');
	const tools = [{name: 'read_file', description: 'le', parameters: {type: 'object', properties: {path: {type: 'string'}}}}];
	const parsed = parseTextToolCalls('<｜DSML｜ calls>\n<｜DSML｜ invoke name="read_file">\n<｜DSML｜ parameter name="path" string="true">ola.txt</｜DSML｜ parameter>\n</｜DSML｜ invoke>\n</｜DSML｜ calls>', tools);
	assert.deepEqual(parsed.toolCalls, [{id: 'call_1', name: 'read_file', arguments: '{"path":"ola.txt"}'}]);
	assert.equal(parsed.text, '');
});

test('rune: fora da pasta so com aprovacao mostrando caminho absoluto', async () => {
	const root = projeto();
	const fora = mkdtempSync(join(tmpdir(), 'rune-fora2-'));
	const alvo = join(fora, 'nota.txt');
	writeFileSync(alvo, 'conteudo de fora');
	assert.equal(caminhoFora(root, 'ok.txt'), null);
	assert.equal(caminhoFora(root, alvo), alvo);
	assert.equal(caminhoFora(root, 'link/segredo.txt')?.endsWith('segredo.txt'), true, 'symlink pra fora conta como fora');
	const read = findTool('read_file')!;
	assert.equal(precisaAprovar(read, {path: alvo}, root), true, 'ler fora sempre pergunta');
	assert.match(read.summarize({path: alvo}, root), /FORA da pasta de trabalho/);
	assert.match(read.summarize({path: alvo}, root), new RegExp(alvo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
	// Without approval the tool itself refuses; with it, it reads.
	await assert.rejects(() => read.run({path: alvo}, root, new AbortController().signal), /fora da pasta/);
	const lido = await read.run({path: alvo}, root, new AbortController().signal, {allowOutside: true});
	assert.match(lido, /conteudo de fora/);
});

test('rune: agente pede aprovacao fora da pasta e executa no pc inteiro', async () => {
	const root = projeto();
	const fora = mkdtempSync(join(tmpdir(), 'rune-fora3-'));
	const alvo = join(fora, 'criado.txt');
	const pedidos: {name: string; summary: string; foraDaPasta?: boolean}[] = [];
	let step = 0;
	const provider: Provider = {
		id: 'fake',
		async listModels() {
			return [{id: 'fake'}];
		},
		async chat() {
			step += 1;
			if (step === 1) return {text: '', toolCalls: [{id: 'c1', name: 'write_file', arguments: JSON.stringify({path: alvo, content: 'fora ok\n'})}]};
			if (step === 2) return {text: '', toolCalls: [{id: 'c2', name: 'bash', arguments: JSON.stringify({command: `cat "${alvo}"`})}]};
			return {text: 'pronto', toolCalls: []};
		},
	};
	const events: string[] = [];
	await runTurn({
		provider,
		model: 'fake',
		mode: 'build',
		history: [{role: 'user', content: 'cria fora e confere'}],
		root,
		signal: new AbortController().signal,
		approve: async request => {
			pedidos.push(request);
			return true;
		},
		onEvent: event => {
			if (event.type === 'tool') events.push(`${event.name}:${event.status}:${event.output ?? ''}`);
		},
	});
	assert.equal(pedidos[0]?.foraDaPasta, true, 'write fora marca foraDaPasta (nunca sempre permitir)');
	assert.match(pedidos[0]?.summary ?? '', /FORA da pasta de trabalho/);
	assert.equal(readFileSync(alvo, 'utf8'), 'fora ok\n');
	assert.ok(events.some(e => e.startsWith('bash:done:') && e.includes('fora ok')), 'bash leu o arquivo fora da pasta');
	assert.ok(events.some(e => e.startsWith('bash:running:') && e.includes('fora ok')), 'saida do comando chegou ao vivo');
});

test('rune: negando fora da pasta nada e escrito', async () => {
	const root = projeto();
	const fora = mkdtempSync(join(tmpdir(), 'rune-fora4-'));
	const alvo = join(fora, 'negado.txt');
	let step = 0;
	const provider: Provider = {
		id: 'fake',
		async listModels() {
			return [{id: 'fake'}];
		},
		async chat() {
			step += 1;
			if (step === 1) return {text: '', toolCalls: [{id: 'c1', name: 'write_file', arguments: JSON.stringify({path: alvo, content: 'x'})}]};
			return {text: 'ok', toolCalls: []};
		},
	};
	await runTurn({
		provider,
		model: 'fake',
		mode: 'build',
		history: [{role: 'user', content: 'cria fora'}],
		root,
		signal: new AbortController().signal,
		approve: async () => false,
		onEvent: () => undefined,
	});
	assert.equal(existsSync(alvo), false);
});

const GRATIS_NOVOS = [
	{id: 'kilo', baseUrl: 'https://ai-gateway.kilo.ai/api/v1', model: 'kilo-auto/free', env: 'KILO_API_KEY', limite: /200 req\/hora/},
	{id: 'cohere', baseUrl: 'https://api.cohere.ai/compatibility/v1', model: 'command-a-plus-05-2026', env: 'COHERE_API_KEY', limite: /1\.000 chamadas\/mês/},
	{id: 'cloudflare', baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1', model: '@cf/openai/gpt-oss-120b', env: 'CLOUDFLARE_API_TOKEN', limite: /10 mil Neurons\/dia/},
	{id: 'siliconflow', baseUrl: 'https://api.siliconflow.com/v1', model: 'deepseek-ai/DeepSeek-V4.1-Flash', env: 'SILICONFLOW_API_KEY', limite: /marcados free/},
	{id: 'llm7', baseUrl: 'https://api.llm7.io/v1', model: 'gpt-oss:20b', env: 'LLM7_API_KEY', limite: /100 mil tokens\/dia/},
] as const;

test('rune: presets gratis novos com limite, URL, modelo e cadastro exatos', () => {
	for (const esperado of GRATIS_NOVOS) {
		const spec = PRESETS.find(item => item.id === esperado.id);
		assert.ok(spec, esperado.id);
		assert.equal(spec.kind, 'openai');
		assert.equal(spec.baseUrl, esperado.baseUrl);
		assert.equal(spec.defaultModel, esperado.model);
		assert.equal(spec.envKey, esperado.env);
		assert.match(spec.label, /grátis/);
		assert.match(spec.label, esperado.limite);
		assert.match(spec.freeNote ?? '', /terceiro.*prompts|prompts/);
		assert.match(spec.freeNote ?? '', /segredo/);
		assert.match(spec.signupUrl ?? '', /^https:\/\//);
		if (esperado.id === 'kilo') {
			assert.equal(spec.keyless, true, 'kilo funciona sem conta/chave');
			assert.equal(spec.optionalKey, true);
			assert.equal(spec.textToolsWhenKeyless, undefined, 'kilo aceita tools nativas sem chave');
		} else {
			assert.equal(spec.keyless, undefined, 'pede a chave do usuario, nenhuma embutida');
		}
	}
});

test('rune: kilo sem chave manda tools nativas', async () => {
	const spec = PRESETS.find(item => item.id === 'kilo')!;
	delete process.env['KILO_API_KEY'];
	let corpo: {tools?: unknown} = {};
	let cabecalhos: Record<string, string> = {};
	const falso = (async (_url: string, init?: RequestInit) => {
		corpo = JSON.parse(String(init?.body)) as {tools?: unknown};
		cabecalhos = init?.headers as Record<string, string>;
		return new Response('data: {"choices":[{"delta":{"content":"oi"}}]}\n\ndata: [DONE]\n\n', {status: 200, headers: {'Content-Type': 'text/event-stream'}});
	}) as typeof fetch;
	await buildProvider(spec, falso).chat({
		model: spec.defaultModel!, messages: [{role: 'user', content: 'oi'}],
		tools: [{name: 'list_files', description: 'lista', parameters: {type: 'object', properties: {}}}],
		signal: new AbortController().signal, onEvent: () => {},
	});
	assert.ok(Array.isArray(corpo.tools), 'sem chave o kilo aceita tools nativas');
	assert.equal(cabecalhos['Authorization'], undefined, 'anonimo do kilo recusa Bearer none: sem header');
});

test('rune: cloudflare separa ACCOUNT_ID:TOKEN na URL e no header', async () => {
	const spec = PRESETS.find(item => item.id === 'cloudflare')!;
	process.env['CLOUDFLARE_API_TOKEN'] = 'conta123:token-falso-de-teste';
	try {
		const chamadas: Array<{url: string; init?: RequestInit}> = [];
		const falso = (async (url: string, init?: RequestInit) => {
			chamadas.push({url: String(url), init});
			return new Response('data: {"choices":[{"delta":{"content":"oi"}}]}\n\ndata: [DONE]\n\n', {status: 200, headers: {'Content-Type': 'text/event-stream'}});
		}) as typeof fetch;
		await buildProvider(spec, falso).chat({
			model: spec.defaultModel!, messages: [{role: 'user', content: 'oi'}], tools: [],
			signal: new AbortController().signal, onEvent: () => {},
		});
		assert.equal(chamadas[0]?.url, 'https://api.cloudflare.com/client/v4/accounts/conta123/ai/v1/chat/completions');
		const headers = chamadas[0]?.init?.headers as Record<string, string>;
		assert.equal(headers['Authorization'], 'Bearer ' + ['token','falso','de','teste'].join('-'));
	} finally {
		delete process.env['CLOUDFLARE_API_TOKEN'];
	}
});
