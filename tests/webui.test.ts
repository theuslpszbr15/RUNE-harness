import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {config} from '../src/registry.js';
import {startWebUi, type WebUi} from '../src/webui.js';
import type {Provider} from '../src/types.js';

process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-web-home-'));
process.env['RUNE_NO_UPDATE_CHECK'] = '1';

function projeto(): string {
	return mkdtempSync(join(tmpdir(), 'rune-web-proj-'));
}

async function comUi<T>(options: Parameters<typeof startWebUi>[0], run: (ui: WebUi, base: string) => Promise<T>): Promise<T> {
	const ui = await startWebUi({token: 'token-de-teste', ...options});
	try {
		return await run(ui, ui.url.split('/?')[0] ?? '');
	} finally {
		await ui.close();
	}
}

const auth = {'x-rune-token': 'token-de-teste', 'content-type': 'application/json'};

test('webui: pagina Modelo C claro e preto, api exige token local', async () => {
	await comUi({cwd: projeto(), checkUpdateImpl: async () => null}, async (_ui, base) => {
		const page = await (await fetch(`${base}/`)).text();
		assert.match(page, /Nova sessão/);
		assert.match(page, /data-theme="dark"/);
		assert.match(page, /prefers-color-scheme: dark/);
		assert.match(page, />Preto</);
		assert.match(page, />Claro</);
		assert.match(page, />Sistema</);
		// Static face: no blink/bob at all — eye motion read as broken.
		assert.doesNotMatch(page, /@keyframes blink/);
		assert.doesNotMatch(page, /@keyframes bob/);
		assert.doesNotMatch(page, /@keyframes hop/);
		// Calm loading: slow skeleton pulse, no sidebar row entrance replay,
		// and list re-renders are skipped when nothing changed.
		assert.match(page, /skelpulse 2\.2s/);
		assert.doesNotMatch(page, /@keyframes rowin/);
		assert.match(page, /renderState\._sessions/);
		assert.match(page, /updateToolCard/);
		assert.doesNotMatch(page, /scale\(\.97,1\.04\)/);
		assert.doesNotMatch(page, /bn-[a-f0-9]{20,}/);
		assert.equal((await fetch(`${base}/api/state`)).status, 401);
		const state = (await (await fetch(`${base}/api/state`, {headers: auth})).json()) as {
			version: string;
			providers: {id: string; freeNote?: string}[];
			update: unknown;
		};
		assert.equal(state.version, '0.7.9');
		assert.equal(state.update, null);
		assert.ok(state.providers.some(p => p.id === 'beavernet' && p.freeNote));
	});
});

test('webui: tema preto/claro/sistema persiste na config', async () => {
	await comUi({cwd: projeto(), checkUpdateImpl: async () => null}, async (_ui, base) => {
		for (const webTheme of ['dark', 'light', 'system'] as const) {
			const res = await fetch(`${base}/api/config`, {method: 'POST', headers: auth, body: JSON.stringify({webTheme})});
			assert.equal(res.status, 200);
			assert.equal(config.read().webTheme, webTheme);
		}
	});
});

test('webui: connect salva chave sem devolver a chave', async () => {
	await comUi({cwd: projeto(), checkUpdateImpl: async () => null}, async (_ui, base) => {
		const res = await fetch(`${base}/api/connect`, {
			method: 'POST',
			headers: auth,
			body: JSON.stringify({id: 'beavernet', key: 'bn-chave-falsa-de-teste', model: 'blue/DeepSeek-V4.1-Flash'}),
		});
		assert.equal(res.status, 200);
		const text = await res.text();
		assert.doesNotMatch(text, /bn-chave-falsa/);
		const state = await (await fetch(`${base}/api/state`, {headers: auth})).text();
		assert.doesNotMatch(state, /bn-chave-falsa/);
		assert.equal(config.read().provider, 'beavernet');
	});
});

test('webui: chat real com mock, streaming, aprovacao com diff e bash sempre pergunta', async () => {
	const root = projeto();
	let step = 0;
	const provider: Provider = {
		id: 'fake',
		async listModels() {
			return [{id: 'modelo-fake'}];
		},
		async chat(request) {
			step += 1;
			if (step === 1) {
				request.onEvent({type: 'thinking', text: 'Vou criar o arquivo.'});
				request.onEvent({type: 'text', text: 'Criando…'});
				return {
					text: 'Criando…',
					toolCalls: [{id: 'c1', name: 'write_file', arguments: JSON.stringify({path: 'ola.txt', content: 'ola rune\n'})}],
				};
			}
			if (step === 2) {
				return {text: '', toolCalls: [{id: 'c2', name: 'bash', arguments: JSON.stringify({command: 'cat ola.txt'})}]};
			}
			request.onEvent({type: 'text', text: 'Pronto: **ola.txt** criado.'});
			return {text: 'Pronto: **ola.txt** criado.', toolCalls: []};
		},
	};
	config.write({...config.read(), provider: 'beavernet', model: 'modelo-fake', mode: 'build'});
	await comUi({cwd: root, providerOverride: provider, checkUpdateImpl: async () => null}, async (_ui, base) => {
		const res = await fetch(`${base}/api/chat`, {
			method: 'POST',
			headers: auth,
			body: JSON.stringify({message: 'cria ola.txt e confere'}),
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
					// write_file pode "sempre"; bash nunca.
					const decision = event['name'] === 'bash' ? 'allow' : 'always';
					if (event['name'] === 'bash') assert.equal(event['canAlways'], false);
					else assert.equal(event['canAlways'], true);
					assert.match(String(event['summary']), /ola\.txt|cat ola/);
					const ok = await fetch(`${base}/api/approve`, {
						method: 'POST',
						headers: auth,
						body: JSON.stringify({id: event['id'], decision}),
					});
					assert.equal(ok.status, 200);
				}
			}
		}
		assert.ok(events.some(e => e['type'] === 'thinking'));
		assert.ok(events.some(e => e['type'] === 'tool' && e['status'] === 'done'));
		assert.ok(events.some(e => e['type'] === 'done'));
		assert.equal(readFileSync(join(root, 'ola.txt'), 'utf8'), 'ola rune\n');
		const state = (await (await fetch(`${base}/api/state`, {headers: auth})).json()) as {sessions: unknown[]};
		assert.ok(state.sessions.length >= 1);
	});
});

test('webui: banner de atualizacao e botao atualizar com mock', async () => {
	let performed = '';
	await comUi(
		{
			cwd: projeto(),
			checkUpdateImpl: async () => ({
				version: '0.3.0',
				tag: 'v0.3.0',
				url: 'https://github.com/theuslpszbr15/RUNE-harness/releases/tag/v0.3.0',
				tarballUrl: 'https://api.github.com/tarball',
			}),
			performUpdateImpl: async (info, opts) => {
				performed = info.version;
				opts?.onProgress?.('Baixando…');
				opts?.onProgress?.('Pronto.');
			},
		},
		async (_ui, base) => {
			const state = (await (await fetch(`${base}/api/state`, {headers: auth})).json()) as {
				update: {version: string; plan: string[]} | null;
			};
			assert.equal(state.update?.version, '0.3.0');
			assert.ok((state.update?.plan.length ?? 0) >= 3);
			const res = await fetch(`${base}/api/update`, {method: 'POST', headers: auth, body: '{}'});
			const text = await res.text();
			assert.match(text, /Baixando/);
			assert.match(text, /"type":"done"/);
			assert.equal(performed, '0.3.0');
			assert.ok(existsSync(join(process.env['RUNE_HOME'] ?? '', 'config.json')));
		},
	);
});

test('webui: copiar mensagem inteira sempre visivel, tabela renderiza, paint nao apaga acoes', async () => {
	await comUi({cwd: projeto(), checkUpdateImpl: async () => null}, async (_ui, base) => {
		const page = await (await fetch(`${base}/`)).text();
		// Copy actions must not be hover-only: on a long message (or touch)
		// opacity:0 read as "the copy button disappeared".
		assert.doesNotMatch(page, /\.msgacts\{[^}]*opacity:0/);
		assert.match(page, /\.msgacts\{[^}]*opacity:\.82/);
		// Visible confirmation on the button itself + clipboard fallback.
		assert.match(page, /Copiado/);
		assert.match(page, /execCommand\('copy'\)/);
		assert.match(page, /title="Copiar a mensagem inteira"/);
		// A queued streaming paint must not wipe the actions appended at
		// the end of the turn.
		assert.match(page, /answerEl\.classList\.contains\('streaming'\)/);
		// addActions is idempotent (no duplicated buttons on re-render).
		assert.match(page, /querySelector\('\.msgacts'\)/);
		// Markdown tables render as tables, not raw pipe paragraphs.
		const script = page.slice(page.lastIndexOf('<script>') + 8).split('</' + 'script>')[0] ?? '';
		const escSrc = script.slice(script.indexOf('\nfunction esc(') + 1, script.indexOf('\nfunction toast'));
		const mdSrc = script.slice(script.indexOf('function md('), script.indexOf('function nearBottom'));
		const md = new Function(`${escSrc}${mdSrc};return md;`)() as (t: string) => string;
		const html = md('Resumo.\n\n| Passo | Resultado |\n|---|---|\n| commit | abc123 |\n\n```powershell\ngit push\n```');
		assert.match(html, /<table>/);
		assert.match(html, /<th>Passo<\/th>/);
		assert.match(html, /<td>abc123<\/td>/);
		assert.match(html, /<pre><code>git push/);
	});
});
