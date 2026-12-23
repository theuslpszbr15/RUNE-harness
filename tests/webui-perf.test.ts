import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {config} from '../src/registry.js';
import {deleteSession, newSession, saveSession} from '../src/sessions.js';
import {secretStore} from '../src/store.js';
import {startWebUi, type WebUi} from '../src/webui.js';
import type {Provider} from '../src/types.js';
import type {UpdateInfo as UpdateInfoT} from '../src/update.js';

process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-perf-home-'));
process.env['RUNE_NO_UPDATE_CHECK'] = '1';
// A developer shell with real keys would add real providers to /api/models.
for (const key of Object.keys(process.env)) if (key.endsWith('_API_KEY')) delete process.env[key];

const auth = {'x-rune-token': 'token-perf', 'content-type': 'application/json'};

function projeto(): string {
	return mkdtempSync(join(tmpdir(), 'rune-perf-proj-'));
}

function resetConfig(): void {
	config.write({...config.read(), provider: 'beavernet', model: 'modelo-fake', mode: 'build', webTheme: 'system', contexts: {}});
}

async function comUi<T>(options: Parameters<typeof startWebUi>[0], run: (base: string) => Promise<T>): Promise<T> {
	const ui: WebUi = await startWebUi({token: 'token-perf', ...options});
	try {
		return await run(ui.url.split('/?')[0] ?? '');
	} finally {
		await ui.close();
	}
}

async function timed(base: string, path: string): Promise<{ms: number; status: number; body: Record<string, unknown>}> {
	const started = performance.now();
	const res = await fetch(`${base}${path}`, {headers: auth});
	const body = (await res.json()) as Record<string, unknown>;
	return {ms: performance.now() - started, status: res.status, body};
}

const fakeProvider: Provider = {
	id: 'fake',
	async listModels() {
		return [{id: 'modelo-fake'}];
	},
	async chat() {
		return {text: 'ok', toolCalls: []};
	},
};

test('perf: /api/state nao espera o check de atualizacao lento', async () => {
	resetConfig();
	let release: (info: UpdateInfoT) => void = () => undefined;
	let calls = 0;
	const checkUpdateImpl = (): Promise<UpdateInfoT> => {
		calls += 1;
		return new Promise(resolve => {
			release = resolve;
		});
	};
	await comUi({cwd: projeto(), providerOverride: fakeProvider, checkUpdateImpl}, async base => {
		const first = await timed(base, '/api/state');
		assert.ok(first.ms < 1000, `state demorou ${Math.round(first.ms)}ms com update check pendente`);
		assert.equal(first.body['update'], null);
		assert.equal(first.body['updatePending'], true);
		assert.ok(Array.isArray(first.body['providers']) && (first.body['providers'] as unknown[]).length > 0);
		const second = await timed(base, '/api/state');
		assert.equal(second.body['updatePending'], true);
		assert.equal(calls, 1, 'check em segundo plano roda uma vez so');

		release({version: '9.9.9', tag: 'v9.9.9', url: 'https://example.invalid', tarballUrl: 'https://example.invalid/t'});
		// Banner data lands in the cache; the next state already carries it.
		for (let i = 0; i < 50; i++) {
			const state = await timed(base, '/api/state');
			if (state.body['updatePending'] === false) {
				assert.equal((state.body['update'] as {version: string}).version, '9.9.9');
				assert.equal(calls, 1);
				return;
			}
			await new Promise(resolve => setTimeout(resolve, 20));
		}
		assert.fail('update nunca chegou no state');
	});
});

test('perf: provedor travado nao segura /api/models dos outros, cache e ?provider=', async () => {
	resetConfig();
	let slowCalls = 0;
	// Ollama hung and ignoring the abort signal; LM Studio answers at once.
	const fetchImpl = (async (url: string) => {
		if (String(url).includes('11434')) {
			slowCalls += 1;
			return new Promise<Response>(() => undefined);
		}
		return new Response(JSON.stringify({data: [{id: 'lm-modelo', context_length: 32768}]}), {
			status: 200,
			headers: {'content-type': 'application/json'},
		});
	}) as typeof fetch;
	await comUi(
		{cwd: projeto(), providerOverride: fakeProvider, fetchImpl, checkUpdateImpl: async () => null, modelsTimeoutMs: 300, modelsCacheMs: 60_000},
		async base => {
			// One provider at a time answers without waiting for the hung one.
			const only = await timed(base, '/api/models?provider=lmstudio');
			assert.equal(only.status, 200);
			assert.ok(only.ms < 1000, `?provider=lmstudio demorou ${Math.round(only.ms)}ms`);
			assert.deepEqual((only.body['models'] as {id: string}[]).map(m => m.id), ['lm-modelo']);
			assert.equal(slowCalls, 0);
			assert.equal((await timed(base, '/api/models?provider=inexistente')).status, 404);
			assert.equal((await timed(base, '/api/models?provider=openai')).status, 404, 'nao conectado nao lista');

			// Full list: partial answer at the per-provider timeout, with the
			// hung provider reported instead of silently swallowing the rest.
			const full = await timed(base, '/api/models');
			assert.ok(full.ms >= 250 && full.ms < 2000, `models demorou ${Math.round(full.ms)}ms`);
			const ids = (full.body['models'] as {id: string}[]).map(m => m.id);
			assert.ok(ids.includes('modelo-fake') && ids.includes('lm-modelo'), `modelos parciais: ${ids.join(',')}`);
			assert.equal(full.body['partial'], true);
			const providers = full.body['providers'] as {provider: string; ok: boolean; cached: boolean; error?: string}[];
			const ollama = providers.find(p => p.provider === 'ollama');
			assert.equal(ollama?.ok, false);
			assert.match(ollama?.error ?? '', /demorou/);
			assert.equal(providers.find(p => p.provider === 'lmstudio')?.ok, true);
			assert.equal(slowCalls, 1);
			// Context window learned without a config write on every call.
			assert.equal(config.read().contexts['lmstudio::lm-modelo'], 32768);

			// Second call comes from the short cache: no new wait, no new fetch.
			const cached = await timed(base, '/api/models');
			assert.ok(cached.ms < 250, `models em cache demorou ${Math.round(cached.ms)}ms`);
			assert.equal(slowCalls, 1);
			assert.ok((cached.body['providers'] as {cached: boolean}[]).every(p => p.cached));

			// ?refresh=1 retries the hung provider (and only waits the timeout).
			const refreshed = await timed(base, '/api/models?refresh=1');
			assert.ok(refreshed.ms < 2000);
			assert.equal(slowCalls, 2);

			// Connecting invalidates that provider's cached error at once.
			const connect = await fetch(`${base}/api/connect`, {
				method: 'POST',
				headers: auth,
				body: JSON.stringify({id: 'ollama', model: 'modelo-fake'}),
			});
			assert.equal(connect.status, 200);
			const afterConnect = await timed(base, '/api/models?provider=ollama');
			assert.equal(afterConnect.status, 200);
			assert.equal((afterConnect.body['providers'] as {ok: boolean}[])[0]?.ok, true);
		},
	);
	resetConfig();
});

test('perf: /api/models nao sobrescreve config mudada durante a busca', async () => {
	resetConfig();
	const fetchImpl = (async (url: string) => {
		if (String(url).includes('11434')) return new Promise<Response>(() => undefined);
		return new Response(JSON.stringify({data: [{id: 'lm-modelo', context_length: 32768}]}), {
			status: 200,
			headers: {'content-type': 'application/json'},
		});
	}) as typeof fetch;
	await comUi(
		{cwd: projeto(), providerOverride: fakeProvider, fetchImpl, checkUpdateImpl: async () => null, modelsTimeoutMs: 400},
		async base => {
			const pending = timed(base, '/api/models');
			await new Promise(resolve => setTimeout(resolve, 50));
			const changed = await fetch(`${base}/api/config`, {method: 'POST', headers: auth, body: JSON.stringify({webTheme: 'dark'})});
			assert.equal(changed.status, 200);
			await pending;
			assert.equal(config.read().webTheme, 'dark', 'tema mudado durante /api/models sobrevive');
			assert.equal(config.read().contexts['lmstudio::lm-modelo'], 32768);
		},
	);
	resetConfig();
});

test('perf: state com muitas sessoes grandes, search com teto e cache invalida', async () => {
	resetConfig();
	const cwd = projeto();
	let marker: ReturnType<typeof newSession> | undefined;
	for (let s = 0; s < 40; s++) {
		const session = newSession(cwd);
		session.messages = Array.from({length: 30}, (_, i) => ({
			role: i % 2 ? ('assistant' as const) : ('user' as const),
			content: `${s === 0 && i === 0 ? 'abacaxi-perf ' : ''}sessao ${s} mensagem ${i} ${'palavra '.repeat(300)}`,
		}));
		saveSession(session);
		if (s === 0) marker = session;
	}
	assert.ok(marker);
	await comUi({cwd, providerOverride: fakeProvider, checkUpdateImpl: async () => null}, async base => {
		type Summary = {id: string; title: string; search: string};
		const first = await timed(base, '/api/state');
		const sessions = first.body['sessions'] as Summary[];
		const found = sessions.find(s => s.id === marker?.id);
		assert.ok(found, 'sessao marcada aparece no state');
		assert.ok(found.search.includes('abacaxi-perf'));
		assert.ok(found.search.length <= 4000, `search com ${found.search.length} chars`);
		assert.ok(sessions.every(s => s.search.length <= 4000));

		const second = await timed(base, '/api/state');
		assert.ok(second.ms < 1000, `state repetido demorou ${Math.round(second.ms)}ms`);

		// A changed file is re-read; a deleted one disappears.
		saveSession({...marker, customTitle: 'Titulo novo perf', messages: [{role: 'user', content: 'banana-perf'}]});
		const third = await timed(base, '/api/state');
		const updated = (third.body['sessions'] as Summary[]).find(s => s.id === marker?.id);
		assert.equal(updated?.title, 'Titulo novo perf');
		assert.ok(updated?.search.includes('banana-perf'));
		deleteSession(marker.id);
		const fourth = await timed(base, '/api/state');
		assert.ok(!(fourth.body['sessions'] as Summary[]).some(s => s.id === marker?.id));
	});
});

test('perf: cofre de segredos le de novo quando o arquivo muda por fora', () => {
	const mine = secretStore<Record<string, string>>('perf-keys.json');
	const other = secretStore<Record<string, string>>('perf-keys.json');
	mine.write({openai: 'chave-um'});
	assert.equal(mine.read()?.['openai'], 'chave-um');
	assert.equal(mine.read()?.['openai'], 'chave-um');
	// Another process/instance rewrites the file: the stamp changes, no stale key.
	other.write({openai: 'chave-dois-bem-mais-longa'});
	assert.equal(mine.read()?.['openai'], 'chave-dois-bem-mais-longa');
	// Mutating a returned object does not poison the cache.
	const leaked = mine.read();
	if (leaked) leaked['openai'] = 'adulterada';
	assert.equal(mine.read()?.['openai'], 'chave-dois-bem-mais-longa');
	mine.clear();
	assert.equal(mine.read(), undefined);
});
