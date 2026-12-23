import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PAGE_HTML} from '../src/webpage.js';
import {PRESETS} from '../src/registry.js';

test('modelos: popover compacto no chat, sem modal gigante', () => {
	assert.match(PAGE_HTML, /id="modelpop"/);
	assert.match(PAGE_HTML, /id="modelchip"/);
	assert.match(PAGE_HTML, /openModelPop\(\$\('modelbtn'\)\)/);
	assert.match(PAGE_HTML, /openModelPop\(\$\('modelchip'\)\)/);
	assert.doesNotMatch(PAGE_HTML, /<h2>Modelos<\/h2>/);
	assert.doesNotMatch(PAGE_HTML, /id=\\?"mlist/);
	// Search, provider groups, current check, click swaps in place.
	assert.match(PAGE_HTML, /Buscar modelo…/);
	assert.match(PAGE_HTML, /mpgroup/);
	assert.match(PAGE_HTML, /mpcheck/);
	assert.match(PAGE_HTML, /Modelo trocado pra/);
	// Esc and outside click close it.
	assert.match(PAGE_HTML, /if\(modelPopAnchor\)closeModelPop\(\)/);
	assert.match(PAGE_HTML, /closest\('#modelpop'\)/);
});

test('página: script inteiro compila (escape quebrado mata a UI)', () => {
	const a = PAGE_HTML.lastIndexOf('<script>') + 8;
	const b = PAGE_HTML.lastIndexOf('</script>');
	assert.doesNotThrow(() => new Function(PAGE_HTML.slice(a, b)));
});

test('modelos: nome limpo, sem prefixo models/', () => {
	const start = PAGE_HTML.indexOf('function cleanModelName');
	assert.ok(start >= 0);
	const fn = PAGE_HTML.slice(start, PAGE_HTML.indexOf('\n', start));
	const clean = new Function(`${fn};return cleanModelName`)() as (id: string) => string;
	assert.equal(clean('models/gemini-3.8-flash'), 'gemini-3.8-flash');
	assert.equal(clean('models/antigravity-preview-latest'), 'antigravity-preview-latest');
	assert.equal(clean('deepseek-ai/deepseek-v4.1-flash-1214'), 'deepseek-ai/deepseek-v4.1-flash-1214');
	assert.equal(clean(''), '');
});

test('conectar: link de criar conta/pegar chave visível em cada provedor', () => {
	// In the provider list and as a big link on the connect form.
	assert.match(PAGE_HTML, /class="getkey"/);
	assert.match(PAGE_HTML, /Pegar chave ↗/);
	assert.match(PAGE_HTML, /class="signuplink"/);
	assert.match(PAGE_HTML, /Criar conta e pegar a chave de API/);
	assert.match(PAGE_HTML, /target="_blank" rel="noreferrer"/);
	// Every keyed preset carries an https signup link (local/custom/copilot exempt).
	for (const spec of PRESETS) {
		if (spec.keyless && !spec.optionalKey) continue;
		if (spec.id === 'custom' || spec.kind === 'copilot') continue;
		assert.match(spec.signupUrl ?? '', /^https:\/\//, spec.id);
	}
});

import {failure, normalizeModelId, openAiProvider, toOpenAiMessages} from '../src/providers/openai.js';

test('gemini: models/ sai do id na lista e no envio do chat', async () => {
	assert.equal(normalizeModelId('models/gemini-3.8-flash'), 'gemini-3.8-flash');
	assert.equal(normalizeModelId('deepseek-v4.1-flash'), 'deepseek-v4.1-flash');
	const auth = async () => ({baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', headers: {Authorization: 'Bearer x'}});
	const seen: {url: string; body?: string}[] = [];
	const fetchImpl = (async (url: string, init?: RequestInit) => {
		seen.push({url, body: init?.body as string});
		if (url.endsWith('/models')) {
			return Response.json({data: [
				{id: 'models/gemini-3.8-flash'}, {id: 'models/gemini-2.5-flash'},
				{id: 'models/text-embedding-004'}, {id: 'models/aqa'},
				{id: 'models/antigravity-preview-latest'}, {id: 'models/deep-research-preview-04-2026'},
			]});
		}
		return new Response('data: {"choices":[{"delta":{"content":"oi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
			{headers: {'content-type': 'text/event-stream'}});
	}) as never;
	const provider = openAiProvider('gemini', auth, fetchImpl);
	const models = await provider.listModels(new AbortController().signal);
	assert.deepEqual(models.map(m => m.id), ['gemini-2.5-flash', 'gemini-3.8-flash']);
	// Saved config from before the fix still carries the prefix; chat strips it.
	const result = await provider.chat({
		model: 'models/gemini-3.8-flash', messages: [{role: 'user', content: 'oi'}],
		tools: [], signal: new AbortController().signal, onEvent: () => {},
	});
	assert.equal(result.text, 'oi');
	assert.equal(JSON.parse(seen[1]?.body ?? '{}').model, 'gemini-3.8-flash');
});

test('gemini: assinatura de pensamento da ferramenta volta no turno seguinte', () => {
	const msgs = toOpenAiMessages([
		{role: 'assistant', content: '', toolCalls: [{id: 'c1', name: 'bash', arguments: '{}', extra: {google: {thought_signature: 'sig'}}}]},
	]);
	assert.deepEqual((msgs[0]?.['tool_calls'] as {extra_content?: unknown}[])[0]?.extra_content, {google: {thought_signature: 'sig'}});
});

test('erros do provedor viram frase clara em pt-BR com o que fazer', async () => {
	const badKey = await failure(Response.json(
		{error: {code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT'}}, {status: 400}));
	assert.match(badKey.message, /chave de API não é válida/);
	assert.match(badKey.message, /\/connect/);
	const notFound = await failure(Response.json(
		{error: {code: 404, message: 'models/x is not found for API version v1beta', status: 'NOT_FOUND'}}, {status: 404}));
	assert.match(notFound.message, /Modelo não encontrado/);
	assert.match(notFound.message, /seletor de modelo/);
	const denied = await failure(Response.json(
		{error: {code: 403, message: 'Permission denied', status: 'PERMISSION_DENIED'}}, {status: 403}));
	assert.match(denied.message, /Acesso negado \(403\)/);
	assert.match(denied.message, /Permission denied/);
});
