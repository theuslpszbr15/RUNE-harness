import {randomBytes, timingSafeEqual} from 'node:crypto';
import {createServer, type IncomingMessage, type Server, type ServerResponse} from 'node:http';
import {runTurn, type AgentEvent} from './agent.js';
import {
	allSpecs,
	buildProvider,
	connectedSpecs,
	config,
	findSpec,
	isConnected,
	keyWarning,
	removeKey,
	saveKey,
	type ProviderSpec,
} from './registry.js';
import {deleteSession, exportMarkdown, loadSession, newSession, renameSession, saveSession, setSessionCwd, type Session} from './sessions.js';
import {ehPastaHome, pastaExiste, resolverPastaTrabalho} from './workdir.js';
import {expandMentions, listProjectFiles, matchFiles} from './files.js';
import {readMemory, remember} from './memory.js';
import {readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {runeHome} from './store.js';
import {contextFor} from './registry.js';
import {exchangeCopilotToken, pollForGithubToken, saveCopilotSession, startDeviceFlow} from './providers/copilot.js';
import {checkForUpdate, performUpdate, planUpdate, installDir, type UpdateInfo} from './update.js';
import {VERSION} from './version.js';
import {PAGE_HTML} from './webpage.js';
import type {FetchLike, Message, ModelInfo, Provider} from './types.js';
import {buildExtraTools, closeMcp, ensureMcp, todoFor} from './extras.js';
import {openCheckpoints} from './checkpoint.js';
import {SessionCost} from './cost.js';
import {imageFromBase64, MAX_IMAGES_PER_MESSAGE, type ImageAttachment} from './vision.js';
import {renderMcpStatus} from './mcp.js';
import type {DescribeImages} from './visionFallback.js';

export type WebUiOptions = {
	cwd: string;
	port?: number;
	token?: string;
	/** Tests inject a fake provider/update check; production uses the real core. */
	providerOverride?: Provider;
	describeImages?: DescribeImages;
	fetchImpl?: FetchLike;
	checkUpdateImpl?: (current: string) => Promise<UpdateInfo | null>;
	performUpdateImpl?: typeof performUpdate;
	/** Tests shrink these; production defaults below. */
	modelsTimeoutMs?: number;
	modelsCacheMs?: number;
};

/** One slow/dead provider must not hold the model picker hostage. */
export const MODELS_TIMEOUT_MS = 6_000;
/** Successful model lists are reused this long; failures for a quarter of it. */
export const MODELS_CACHE_MS = 60_000;

export type WebUi = {server: Server; url: string; token: string; close: () => Promise<void>};

type PendingApproval = {name: string; canAlways: boolean; sessionId: string; resolve: (ok: boolean) => void};

const MAX_BODY = 12_000_000; // room for base64 image attachments

function json(res: ServerResponse, status: number, data: unknown): void {
	const body = JSON.stringify(data);
	res.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'});
	res.end(body);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += (chunk as Buffer).length;
		if (size > MAX_BODY) throw new Error('Pedido grande demais.');
		chunks.push(chunk as Buffer);
	}
	const text = Buffer.concat(chunks).toString('utf8');
	if (!text) return {};
	const parsed: unknown = JSON.parse(text);
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Pedido inválido.');
	return parsed as Record<string, unknown>;
}

function sse(res: ServerResponse): (event: Record<string, unknown>) => void {
	res.writeHead(200, {
		'content-type': 'text/event-stream; charset=utf-8',
		'cache-control': 'no-store',
		connection: 'keep-alive',
		'x-accel-buffering': 'no',
	});
	return event => {
		if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
	};
}

function publicSpec(spec: ProviderSpec) {
	return {
		id: spec.id,
		label: spec.label,
		kind: spec.kind,
		baseUrl: spec.baseUrl,
		keyless: Boolean(spec.keyless),
		optionalKey: Boolean(spec.optionalKey),
		connected: isConnected(spec),
		...(spec.defaultModel ? {defaultModel: spec.defaultModel} : {}),
		...(spec.freeNote ? {freeNote: spec.freeNote} : {}),
		...(spec.signupUrl ? {signupUrl: spec.signupUrl} : {}),
	};
}

/** Messages as the page shows them: tool summaries recomputed, secrets never included. */
function publicMessages(messages: Message[]) {
	return messages.map(message => ({
		role: message.role,
		content: message.content,
		...(message.reasoning ? {reasoning: message.reasoning} : {}),
		...(message.images?.length ? {images: message.images.map(img => ({name: img.name, mime: img.mime, bytes: img.bytes}))} : {}),
		...(message.toolCalls
			? {
					toolCalls: message.toolCalls.map(call => {
						let summary = call.name;
						try {
							const args = JSON.parse(call.arguments || '{}') as Record<string, unknown>;
							summary =
								call.name === 'bash'
									? `$ ${String(args['command'] ?? '')}`
									: String(args['path'] ?? args['query'] ?? call.name);
						} catch {
							// Keep the bare name.
						}
						return {id: call.id, name: call.name, summary};
					}),
				}
			: {}),
	}));
}

/**
 * Local web UI server. Binds 127.0.0.1 only and requires a per-run token on
 * every API call, so other sites/processes cannot drive the harness. Keys are
 * accepted over that token channel and stored via the same secret store as
 * the TUI; they are never sent back to the page.
 */
export async function startWebUi(options: WebUiOptions): Promise<WebUi> {
	const token = options.token ?? randomBytes(24).toString('base64url');
	const approvals = new Map<string, PendingApproval>();
	const alwaysAllowed = new Set<string>();
	/** One run per session: two chats can answer at once without mixing. */
	const busy = new Map<string, AbortController>();
	let copilotState: {status: 'idle' | 'waiting' | 'done' | 'error'; error?: string} = {status: 'idle'};
	const sessionCosts = new Map<string, SessionCost>();

	// Update check runs in the background, once per server: /api/state must
	// answer from local state alone, or a slow GitHub freezes the first paint
	// (providers, sessions, everything) for seconds. The page re-reads state
	// while `updatePending` is true and the banner appears when it lands.
	let updateCache: UpdateInfo | null | undefined;
	let updateCheck: Promise<UpdateInfo | null> | null = null;
	let updatePlan: string[] | undefined;
	const kickUpdateCheck = (): Promise<UpdateInfo | null> => {
		if (updateCache !== undefined) return Promise.resolve(updateCache);
		updateCheck ??= (async () => {
			try {
				return await (options.checkUpdateImpl ?? (current => checkForUpdate(current, options.fetchImpl)))(VERSION);
			} catch {
				return null;
			}
		})().then(info => {
			updateCache = info;
			updateCheck = null;
			return info;
		});
		return updateCheck;
	};
	void kickUpdateCheck();

	// Session summaries cached per file (mtime+size): /api/state used to
	// re-read, re-parse and re-join every message of every session on each
	// call. Only a changed file is parsed again; the search text stops at
	// the cap instead of joining the whole history and slicing after.
	type SessionSummary = {id: string; title: string; cwd: string; cwdMissing?: boolean; cwdIsHome?: boolean; updatedAt: string; search: string};
	const summaryCache = new Map<string, {mtimeMs: number; size: number; summary: SessionSummary | null}>();
	const sessionSummaries = (): SessionSummary[] => {
		const dir = join(runeHome(), 'sessions');
		let names: string[];
		try {
			names = readdirSync(dir);
		} catch {
			return [];
		}
		const seen = new Set<string>();
		const out: SessionSummary[] = [];
		for (const name of names) {
			if (!name.endsWith('.json')) continue;
			const id = name.slice(0, -5);
			seen.add(id);
			let stat;
			try {
				stat = statSync(join(dir, name));
			} catch {
				continue;
			}
			let cached = summaryCache.get(id);
			if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
				const session = loadSession(id);
				let summary: SessionSummary | null = null;
				if (session && session.messages.length > 0) {
					let search = '';
					for (const message of session.messages) {
						if (search.length >= 4000) break;
						if (typeof message.content !== 'string') continue;
						search += `${search ? ' ' : ''}${message.content.slice(0, 4000 - search.length)}`;
					}
					summary = {id: session.id, title: session.title, cwd: session.cwd, updatedAt: session.updatedAt, search: search.slice(0, 4000).toLowerCase()};
				}
				cached = {mtimeMs: stat.mtimeMs, size: stat.size, summary};
				summaryCache.set(id, cached);
			}
			if (cached.summary) out.push(cached.summary);
		}
		for (const id of summaryCache.keys()) if (!seen.has(id)) summaryCache.delete(id);
		// Folder liveness is checked fresh: it can die while the summary is cached.
		return out
			.map(summary => ({...summary, cwdMissing: !pastaExiste(summary.cwd), cwdIsHome: ehPastaHome(summary.cwd)}))
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	};

	// Model lists cached per provider, fetched in parallel with a short
	// timeout each: one hung provider (even one ignoring the abort signal)
	// returns as a per-provider error while the others answer normally.
	type ModelsEntry = {ok: boolean; models: ModelInfo[]; error?: string; expiresAt: number};
	const modelsCache = new Map<string, ModelsEntry>();
	const modelsInflight = new Map<string, Promise<ModelsEntry>>();
	const modelsTimeoutMs = options.modelsTimeoutMs ?? MODELS_TIMEOUT_MS;
	const modelsCacheMs = options.modelsCacheMs ?? MODELS_CACHE_MS;
	const invalidateModels = (providerId: string): void => {
		modelsCache.delete(providerId);
		modelsInflight.delete(providerId);
	};
	const fetchProviderModels = (spec: ProviderSpec, currentProvider: string, refresh: boolean): Promise<ModelsEntry & {cached: boolean}> => {
		const hit = modelsCache.get(spec.id);
		if (!refresh && hit && hit.expiresAt > Date.now()) return Promise.resolve({...hit, cached: true});
		const pending = modelsInflight.get(spec.id);
		if (pending) return pending.then(entry => ({...entry, cached: false}));
		const provider = options.providerOverride && spec.id === currentProvider ? options.providerOverride : buildProvider(spec, options.fetchImpl);
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_resolve, reject) => {
			timer = setTimeout(() => {
				controller.abort();
				const wait = modelsTimeoutMs >= 1000 ? `${Math.round(modelsTimeoutMs / 1000)}s` : `${modelsTimeoutMs}ms`;
				reject(new Error(`${spec.label} demorou mais de ${wait} pra listar os modelos. Confere se ele está no ar e tenta de novo.`));
			}, modelsTimeoutMs);
			timer.unref?.();
		});
		const run: Promise<ModelsEntry> = Promise.race([provider.listModels(controller.signal), timeout])
			.then(
				models => ({ok: true, models, expiresAt: Date.now() + modelsCacheMs}),
				(error: unknown) => {
					const name = (error as {name?: string})?.name;
					const message =
						name === 'TimeoutError' || name === 'AbortError'
							? `${spec.label} demorou demais pra listar os modelos. Confere se ele está no ar e tenta de novo.`
							: error instanceof Error
								? error.message
								: String(error);
					return {ok: false, models: [], error: message.slice(0, 300), expiresAt: Date.now() + Math.min(15_000, modelsCacheMs)};
				},
			)
			.then(entry => {
				clearTimeout(timer);
				// A connect during the fetch invalidates this run: its result
				// (possibly an old-key error) must not land in the cache.
				if (modelsInflight.get(spec.id) === run) {
					modelsInflight.delete(spec.id);
					modelsCache.set(spec.id, entry);
				}
				return entry;
			});
		modelsInflight.set(spec.id, run);
		return run.then(entry => ({...entry, cached: false}));
	};

	const authorized = (req: IncomingMessage): boolean => {
		const given = req.headers['x-rune-token'];
		if (typeof given !== 'string' || given.length !== token.length) return false;
		return timingSafeEqual(Buffer.from(given), Buffer.from(token));
	};

	// Local state only — never waits on the network.
	const state = () => {
		const cfg = config.read();
		void kickUpdateCheck();
		if (updateCache && !updatePlan) updatePlan = planUpdate(installDir()).steps;
		return {
			version: VERSION,
			cwd: options.cwd,
			cwdIsHome: ehPastaHome(options.cwd),
			config: {provider: cfg.provider, model: cfg.model, mode: cfg.mode, webTheme: cfg.webTheme ?? 'system', contextLimit: contextFor(cfg) ?? null, autoApprove: Boolean(cfg.autoApprove)},
			providers: [...allSpecs(cfg), ...(findSpec('custom', cfg) ? [] : [{id: 'custom', label: 'Outra API compatível com OpenAI', kind: 'openai' as const, baseUrl: ''}])].map(publicSpec),
			busySessions: [...busy.keys()],
			sessions: sessionSummaries(),
			update: updateCache ? {...updateCache, plan: updatePlan ?? []} : null,
			updatePending: updateCache === undefined,
		};
	};

	const server = createServer((req, res) => {
		void (async () => {
			const url = new URL(req.url ?? '/', 'http://127.0.0.1');
			try {
				if (url.pathname === '/' && req.method === 'GET') {
					res.writeHead(200, {
						'content-type': 'text/html; charset=utf-8',
						'cache-control': 'no-store',
						'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'",
						'x-content-type-options': 'nosniff',
					});
					// Stamp the saved theme so the first paint is already in it —
				// no light flash flipping to black once state loads.
				const pref = config.read().webTheme ?? 'system';
				res.end(PAGE_HTML.replace('<html lang="pt-BR" data-theme="light">',
					`<html lang="pt-BR" data-theme="${pref === 'dark' ? 'dark' : 'light'}" data-theme-pref="${pref}">`));
					return;
				}
				if (!url.pathname.startsWith('/api/')) return json(res, 404, {error: 'Não encontrado.'});
				if (!authorized(req)) return json(res, 401, {error: 'Token local inválido. Abre o link que o RUNE imprimiu no terminal.'});

				if (url.pathname === '/api/state' && req.method === 'GET') return json(res, 200, state());

				if (url.pathname === '/api/session' && req.method === 'GET') {
					const session = loadSession(url.searchParams.get('id') ?? '');
					if (!session) return json(res, 404, {error: 'Conversa não encontrada.'});
					// Resumed chat whose folder died: say so and offer the folder
					// RUNE was opened in, without touching the history.
					const resolvida = resolverPastaTrabalho(session.cwd, options.cwd);
					return json(res, 200, {
						id: session.id, title: session.title, cwd: session.cwd, cwdIsHome: ehPastaHome(session.cwd), messages: publicMessages(session.messages),
						...(resolvida.morta ? {cwdMissing: true, cwdNotice: resolvida.aviso, suggestedCwd: resolvida.root} : {}),
					});
				}

				if (url.pathname === '/api/models' && req.method === 'GET') {
					// ?provider=<id> busca só um; ?refresh=1 ignora o cache curto.
					// Resposta: {models, providers: [{provider, providerLabel, ok,
					// cached, count, error?}], partial} — models keeps its old shape,
					// a slow/dead provider shows up as ok:false instead of holding
					// the whole list (or vanishing silently).
					const cfg = config.read();
					const only = url.searchParams.get('provider');
					const refresh = url.searchParams.get('refresh') === '1';
					let specs = connectedSpecs(cfg);
					if (only) {
						specs = specs.filter(spec => spec.id === only);
						if (specs.length === 0) return json(res, 404, {error: `Provedor não conectado ou desconhecido: ${only}`});
					}
					const results = await Promise.all(
						specs.map(async spec => ({spec, entry: await fetchProviderModels(spec, cfg.provider, refresh)})),
					);
					const models: {provider: string; providerLabel: string; id: string}[] = [];
					for (const {spec, entry} of results) {
						for (const model of entry.models) models.push({provider: spec.id, providerLabel: spec.label, id: model.id});
					}
					// Learn context windows into a fresh config read: writing the
					// pre-fetch snapshot would clobber provider/model/theme changes
					// made while providers were answering.
					const fresh = config.read();
					let learned = false;
					for (const {spec, entry} of results) {
						for (const model of entry.models) {
							if (model.context && fresh.contexts[`${spec.id}::${model.id}`] !== model.context) {
								fresh.contexts[`${spec.id}::${model.id}`] = model.context;
								learned = true;
							}
						}
					}
					if (learned) config.write(fresh);
					return json(res, 200, {
						models,
						providers: results.map(({spec, entry}) => ({
							provider: spec.id,
							providerLabel: spec.label,
							ok: entry.ok,
							cached: entry.cached,
							count: entry.models.length,
							...(entry.error ? {error: entry.error} : {}),
						})),
						partial: results.some(({entry}) => !entry.ok),
					});
				}

				if (url.pathname === '/api/connect/copilot/status' && req.method === 'GET') {
					return json(res, 200, copilotState);
				}

				if (url.pathname === '/api/files' && req.method === 'GET') {
					return json(res, 200, {files: matchFiles(listProjectFiles(resolverPastaTrabalho(options.cwd).root), url.searchParams.get('q') ?? '', 8)});
				}
				if (url.pathname === '/api/memory' && req.method === 'GET') {
					return json(res, 200, {memory: readMemory()});
				}
				if (url.pathname === '/api/mcp' && req.method === 'GET') {
					const manager = await ensureMcp(resolverPastaTrabalho(options.cwd).root);
					return json(res, 200, {text: renderMcpStatus(manager), servers: manager.listServers()});
				}
				if (url.pathname === '/api/todo' && req.method === 'GET') {
					const id = url.searchParams.get('sessionId') ?? '';
					return json(res, 200, {text: id ? todoFor(id).render() : 'Nenhuma conversa aberta.'});
				}

				if (req.method !== 'POST') return json(res, 405, {error: 'Método não permitido.'});
				const body = await readBody(req);

				if (url.pathname === '/api/session/rename') {
					const renamed = typeof body['id'] === 'string' ? renameSession(body['id'], String(body['title'] ?? '')) : undefined;
					if (!renamed) return json(res, 404, {error: 'Conversa não encontrada.'});
					return json(res, 200, {ok: true, title: renamed.title});
				}
				if (url.pathname === '/api/session/cwd') {
					const id = typeof body['id'] === 'string' ? body['id'] : '';
					const cwd = typeof body['cwd'] === 'string' ? body['cwd'].trim() : '';
					if (!id || !cwd) return json(res, 400, {error: 'Uso: /pasta <caminho> numa conversa aberta.'});
					if (busy.has(id)) return json(res, 409, {error: 'Esta conversa está respondendo. Espera ou interrompe ela pra trocar a pasta.'});
					try {
						const trocada = setSessionCwd(id, cwd);
						if (!trocada) return json(res, 404, {error: 'Conversa não encontrada.'});
						return json(res, 200, {ok: true, cwd: trocada.cwd});
					} catch (error) {
						return json(res, 400, {error: error instanceof Error ? error.message : String(error)});
					}
				}
				if (url.pathname === '/api/session/export') {
					const session = typeof body['id'] === 'string' ? loadSession(body['id']) : undefined;
					if (!session) return json(res, 404, {error: 'Conversa não encontrada.'});
					return json(res, 200, {markdown: exportMarkdown(session), filename: `rune-${session.id.slice(0, 19)}.md`});
				}
				if (url.pathname === '/api/remember') {
					try { return json(res, 200, {ok: true, saved: remember(String(body['text'] ?? ''))}); }
					catch (error) { return json(res, 400, {error: error instanceof Error ? error.message : String(error)}); }
				}
				if (url.pathname === '/api/mcp') {
					const manager = await ensureMcp(resolverPastaTrabalho(options.cwd).root);
					const action = String(body['action'] ?? 'list');
					const name = String(body['name'] ?? '');
					try {
						if (action === 'off') await manager.disable(name);
						else if (action === 'on') { manager.enable(name); await manager.connect(name); }
						else if (action === 'reload') { manager.reload(); await manager.connectAll(); }
					} catch (error) {
						return json(res, 400, {error: error instanceof Error ? error.message : String(error)});
					}
					return json(res, 200, {ok: true, text: renderMcpStatus(manager)});
				}
				if (url.pathname === '/api/todo') {
					const id = String(body['sessionId'] ?? '');
					if (!id) return json(res, 400, {error: 'Nenhuma conversa aberta.'});
					const todo = todoFor(id);
					if (body['action'] === 'clear') todo.clear();
					return json(res, 200, {ok: true, text: todo.render()});
				}
				if (url.pathname === '/api/undo') {
					const id = String(body['sessionId'] ?? '');
					const session = loadSession(id);
					if (!session) return json(res, 400, {error: 'Nada para desfazer.'});
					const undone = openCheckpoints(id).undoLast();
					if (!undone) return json(res, 400, {error: 'Nada para desfazer.'});
					const messages = session.messages.slice(0, undone.historyLength ?? session.messages.length);
					saveSession({...session, messages});
					return json(res, 200, {ok: true, prompt: undone.prompt ?? '', restored: undone.restored, messages: publicMessages(messages)});
				}
				if (url.pathname === '/api/compact') {
					const cfg = config.read();
					const spec = findSpec(cfg.provider, cfg);
					const session = typeof body['sessionId'] === 'string' ? loadSession(body['sessionId']) : undefined;
					if (!spec || !cfg.model) return json(res, 400, {error: 'Conecta um provedor primeiro.'});
					if (!session || session.messages.length < 2) return json(res, 400, {error: 'Ainda não há o que resumir.'});
					if (busy.has(session.id)) return json(res, 409, {error: 'Esta conversa já está respondendo. Espera ou interrompe ela.'});
					const transcript = session.messages
						.filter(message => message.role === 'user' || (message.role === 'assistant' && message.content))
						.map(message => `${message.role === 'user' ? 'Usuário' : 'Assistente'}: ${message.content}`)
						.join('\n\n');
					const controller = new AbortController();
					busy.set(session.id, controller);
					try {
						const result = await (options.providerOverride ?? buildProvider(spec, options.fetchImpl)).chat({
							model: cfg.model,
							messages: [
								{role: 'system', content: 'Resuma a conversa a seguir em tópicos curtos, preservando decisões, arquivos tocados e pendências.'},
								{role: 'user', content: transcript.slice(-120_000)},
							],
							tools: [], signal: controller.signal, onEvent: () => undefined,
						});
						const messages: Message[] = [{role: 'user', content: `Resumo da conversa até aqui:\n${result.text}`}];
						saveSession({...session, messages});
						return json(res, 200, {ok: true, messages: publicMessages(messages)});
					} finally { busy.delete(session.id); }
				}

				if (url.pathname === '/api/config') {
					const cfg = config.read();
					if (body['mode'] === 'build' || body['mode'] === 'plan') cfg.mode = body['mode'];
					if (body['webTheme'] === 'system' || body['webTheme'] === 'light' || body['webTheme'] === 'dark') cfg.webTheme = body['webTheme'];
					if (typeof body['autoApprove'] === 'boolean') cfg.autoApprove = body['autoApprove'];
					if (typeof body['provider'] === 'string' && findSpec(body['provider'], cfg)) cfg.provider = body['provider'];
					if (typeof body['model'] === 'string') cfg.model = body['model'].trim();
					config.write(cfg);
					return json(res, 200, {ok: true});
				}

				if (url.pathname === '/api/session/delete') {
					if (typeof body['id'] === 'string') { busy.get(body['id'])?.abort(); deleteSession(body['id']); }
					return json(res, 200, {ok: true});
				}

				if (url.pathname === '/api/connect') {
					const cfg = config.read();
					const id = String(body['id'] ?? '');
					let spec = findSpec(id, cfg);
					if (id === 'custom') {
						const baseUrl = String(body['baseUrl'] ?? '').trim().replace(/\/$/, '');
						if (!/^https?:\/\//.test(baseUrl)) return json(res, 400, {error: 'URL base inválida.'});
						const slug =
							String(body['label'] ?? 'custom')
								.toLowerCase()
								.replace(/[^a-z0-9]+/g, '-')
								.replace(/^-|-$/g, '')
								.slice(0, 30) || 'custom';
						spec = {id: `custom-${slug}`, label: String(body['label'] ?? '').trim() || 'Outra API', kind: 'openai', baseUrl};
						cfg.custom = [...cfg.custom.filter(item => item.id !== spec?.id), spec];
					}
					if (!spec) return json(res, 404, {error: 'Provedor desconhecido.'});
					if (spec.kind === 'copilot') return json(res, 400, {error: 'Use o login do Copilot.'});
					const key = typeof body['key'] === 'string' ? body['key'] : '';
					if (!spec.keyless && !key.trim()) return json(res, 400, {error: 'Cola a chave de API.'});
					// Optional-key providers (BeaverNet) work with no account: empty
					// or the literal "none" clears any saved key instead of storing it.
					if (key.trim() && key.trim().toLowerCase() !== 'none') saveKey(spec.id, key);
					else if (spec.optionalKey) removeKey(spec.id);
					cfg.provider = spec.id;
					const model = String(body['model'] ?? '').trim();
					if (model) cfg.model = model;
					else if (spec.defaultModel) cfg.model = spec.defaultModel;
					config.write(cfg);
					invalidateModels(spec.id);
					const warning = key.trim() && key.trim().toLowerCase() !== 'none' ? keyWarning(spec, key) : undefined;
					return json(res, 200, {ok: true, ...(warning ? {warning} : {})});
				}

				if (url.pathname === '/api/connect/copilot/start') {
					const controller = new AbortController();
					const device = await startDeviceFlow('github.com', controller.signal, options.fetchImpl);
					copilotState = {status: 'waiting'};
					void (async () => {
						try {
							const githubToken = await pollForGithubToken('github.com', device, controller.signal, options.fetchImpl);
							saveCopilotSession(await exchangeCopilotToken(githubToken, undefined, controller.signal, options.fetchImpl));
							const cfg = config.read();
							cfg.provider = 'copilot';
							if (!cfg.model) cfg.model = 'gpt-4.1';
							config.write(cfg);
							invalidateModels('copilot');
							copilotState = {status: 'done'};
						} catch (error) {
							copilotState = {status: 'error', error: error instanceof Error ? error.message : String(error)};
						}
					})();
					return json(res, 200, {userCode: device.userCode, verificationUri: device.verificationUri});
				}

				if (url.pathname === '/api/approve') {
					const pending = approvals.get(String(body['id'] ?? ''));
					if (!pending) return json(res, 404, {error: 'Aprovação expirada.'});
					approvals.delete(String(body['id']));
					const decision = body['decision'];
					// "Sempre" never covers bash or outside paths, whatever the page sends.
					if (decision === 'always' && pending.canAlways) alwaysAllowed.add(pending.name);
					pending.resolve(decision === 'allow' || decision === 'always');
					return json(res, 200, {ok: true});
				}

				if (url.pathname === '/api/abort') {
					const target = typeof body['sessionId'] === 'string' && body['sessionId'] ? body['sessionId'] : undefined;
					if (target) busy.get(target)?.abort();
					else for (const controller of busy.values()) controller.abort();
					for (const [id, pending] of approvals) {
						if (!target || pending.sessionId === target) { pending.resolve(false); approvals.delete(id); }
					}
					return json(res, 200, {ok: true});
				}

				if (url.pathname === '/api/update') {
					const send = sse(res);
					try {
						// Explicit click may wait: join the background check if it is
						// still running, re-check fresh if it already said "none".
						let info = updateCache;
						if (info === undefined) info = await kickUpdateCheck();
						else if (info === null) {
							updateCache = undefined;
							info = await kickUpdateCheck();
						}
						if (!info) {
							send({type: 'error', error: `O RUNE já está na versão mais nova (v${VERSION}).`});
						} else {
							await (options.performUpdateImpl ?? performUpdate)(info, {
								...(options.fetchImpl ? {fetchImpl: options.fetchImpl} : {}),
								onProgress: line => send({type: 'progress', line}),
							});
							updateCache = null;
							send({type: 'done', version: info.version});
						}
					} catch (error) {
						send({type: 'error', error: error instanceof Error ? error.message : String(error)});
					}
					res.end();
					return;
				}

				if (url.pathname === '/api/chat') {
					const cfg = config.read();
					const spec = findSpec(cfg.provider, cfg);
					if (!spec || !cfg.model) return json(res, 400, {error: 'Conecta um provedor e escolhe um modelo primeiro.'});
					if (!options.providerOverride && !isConnected(spec)) return json(res, 400, {error: `Falta conectar ${spec.label}.`});
					const message = String(body['message'] ?? '').trim();
					const rawImages = Array.isArray(body['images']) ? body['images'] : [];
					if (!message && rawImages.length === 0) return json(res, 400, {error: 'Mensagem vazia.'});
					if (rawImages.length > MAX_IMAGES_PER_MESSAGE) return json(res, 400, {error: `No máximo ${MAX_IMAGES_PER_MESSAGE} imagens por mensagem.`});
					let images: ImageAttachment[] = [];
					try {
						images = rawImages.map(item => {
							const img = (item ?? {}) as Record<string, unknown>;
							return imageFromBase64({name: String(img['name'] ?? 'imagem'), mime: String(img['mime'] ?? ''), base64: String(img['base64'] ?? '')});
						});
						// Text-only model: the agent describes the image via the free vision fallback.
					} catch (error) {
						return json(res, 400, {error: error instanceof Error ? error.message : String(error)});
					}

					const carregada: Session | undefined =
						typeof body['sessionId'] === 'string' && body['sessionId'] ? loadSession(body['sessionId']) : undefined;
					let session: Session = carregada ?? newSession(resolverPastaTrabalho(options.cwd).root);
					if (busy.has(session.id)) return json(res, 409, {error: 'Esta conversa já está respondendo. Espera, interrompe ela ou manda em outra conversa.'});
					// Dead session folder: recover before mentions/tools and persist
					// the swap, so this chat keeps its terminal and its history.
					const resolvida = resolverPastaTrabalho(session.cwd || options.cwd, options.cwd);
					const root = resolvida.root;
					if (resolvida.morta) session = {...session, cwd: root};
					const {prompt: expanded} = expandMentions(message, root);
					const send = sse(res);
					const checkpoints = openCheckpoints(session.id, {onWarn: warning => send({type: 'notice', text: warning})});
					const checkpointTurn = checkpoints.beginTurn({prompt: message, historyLength: session.messages.length});
					const history: Message[] = [...session.messages, {role: 'user', content: expanded || 'Descreve esta imagem.', ...(images.length ? {images} : {})}];
					saveSession({...session, messages: history});
					send({type: 'session', id: session.id});
					if (resolvida.aviso) send({type: 'notice', text: resolvida.aviso});
					const controller = new AbortController();
					busy.set(session.id, controller);
					req.on('close', () => {
						// Browser tab closed mid-turn: stop spending and unblock approvals.
						if (!res.writableEnded) controller.abort();
					});
					const provider = options.providerOverride ?? buildProvider(spec, options.fetchImpl);
					const onBeforeWrite = (path: string) => void checkpoints.beforeWrite(path, checkpointTurn.id);
					const approve = (request: {name: string; summary: string; perigo?: string; foraDaPasta?: boolean}): Promise<boolean> => {
								// Auto-approve is the user's switch: it approves everything that
								// would ask (bash, outside paths, secrets, confirmable danger).
								// Blocked commands never reach here — the agent refuses them first.
								// Read fresh so toggling mid-turn takes effect at once.
								if (config.read().autoApprove) return Promise.resolve(true);
								if (!request.perigo && !request.foraDaPasta && request.name !== 'bash' && alwaysAllowed.has(request.name)) {
									return Promise.resolve(true);
								}
								const id = randomBytes(9).toString('base64url');
								return new Promise<boolean>(resolve => {
									approvals.set(id, {name: request.name, sessionId: session.id, canAlways: request.name !== 'bash' && !request.perigo && !request.foraDaPasta, resolve});
									send({
										type: 'approval',
										id,
										name: request.name,
										summary: request.summary,
										...(request.perigo ? {perigo: request.perigo} : {}),
										canAlways: request.name !== 'bash' && !request.perigo && !request.foraDaPasta,
										...(request.foraDaPasta ? {foraDaPasta: true} : {}),
									});
								});
					};
					try {
						const extras = await buildExtraTools({
							sessionId: session.id, provider, model: cfg.model, mode: cfg.mode, root,
							signal: controller.signal, approve, onBeforeWrite,
							onEvent: (event: AgentEvent) => send({...event}),
						});
						const cost = sessionCosts.get(session.id) ?? new SessionCost();
						sessionCosts.set(session.id, cost);
						await runTurn({
							provider,
							model: cfg.model,
							mode: cfg.mode,
							history,
							root,
							fallbackRoot: options.cwd,
							onRootChange: novaPasta => {
								session = {...session, cwd: novaPasta};
								saveSession({...session, messages: history});
							},
							signal: controller.signal,
							extraTools: extras.tools,
							onEvent: (event: AgentEvent) => {
								if (event.type === 'usage') {
									cost.add(cfg.model, spec.id, event.usage, {spec});
									send({...event, cost: cost.label()});
								} else send({...event});
							},
							onBeforeWrite,
							...(options.describeImages ? {describeImages: options.describeImages} : {}),
							onMessage: added => {
								history.push(added);
								saveSession({...session, messages: history});
							},
							approve,
						});
						send({type: 'done', sessionId: session.id});
					} catch (error) {
						if (!controller.signal.aborted) {
							send({type: 'error', error: error instanceof Error ? error.message : String(error)});
						}
					} finally {
						busy.delete(session.id);
						saveSession({...session, messages: history});
						res.end();
					}
					return;
				}

				return json(res, 404, {error: 'Não encontrado.'});
			} catch (error) {
				if (!res.headersSent) json(res, 500, {error: error instanceof Error ? error.message : String(error)});
				else if (!res.writableEnded) res.end();
			}
		})();
	});

	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(options.port ?? 0, '127.0.0.1', resolve);
	});
	const address = server.address();
	const port = typeof address === 'object' && address ? address.port : (options.port ?? 0);
	return {
		server,
		token,
		url: `http://127.0.0.1:${port}/?token=${token}`,
		close: () =>
			new Promise<void>(resolve => {
				for (const controller of busy.values()) controller.abort();
				void closeMcp();
				server.close(() => resolve());
				server.closeAllConnections?.();
			}),
	};
}
