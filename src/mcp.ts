import {spawn, type ChildProcessWithoutNullStreams} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {runeHome} from './store.js';
import {clip, type Tool} from './tools.js';
import {VERSION} from './version.js';

/**
 * MCP client over stdio (JSON-RPC 2.0, newline-delimited), no dependencies.
 * Config lives in ~/.rune/mcp.json:
 *   {"servers": {"nome": {"command": "npx", "args": ["-y", "pacote"], "env": {"CHAVE": "…"}, "disabled": false}}}
 * The env of a server is passed to its process only: it is never logged,
 * listed or put in an error message.
 */

export type McpServerConfig = {
	command: string;
	args?: string[];
	env?: Record<string, string>;
	disabled?: boolean;
};

export type McpConfig = {servers: Record<string, McpServerConfig>};

export type McpToolInfo = {
	server: string;
	/** Original tool name on the server. */
	name: string;
	/** Name exposed to the model: mcp__servidor__ferramenta. */
	fullName: string;
	description: string;
	inputSchema: Record<string, unknown>;
};

export type McpServerStatus = {
	name: string;
	command: string;
	disabled: boolean;
	connected: boolean;
	toolCount: number;
	error?: string;
};

export type McpOptions = {
	/** Path of mcp.json. Defaults to ~/.rune/mcp.json (via runeHome()). */
	configPath?: string;
	/** Per-request timeout (connect, tools/list, tools/call). */
	timeoutMs?: number;
	/** Working folder handed to the server processes. */
	cwd?: string;
	/** Grace period for a clean shutdown before SIGKILL. */
	shutdownGraceMs?: number;
};

const DEFAULT_TIMEOUT_MS = 30_000;
const PROTOCOL_VERSION = '2024-11-05';

export function mcpConfigPath(): string {
	return join(runeHome(), 'mcp.json');
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Missing file means no servers. A broken file is an error the user must see and fix. */
export function loadMcpConfig(path = mcpConfigPath()): McpConfig {
	if (!existsSync(path)) return {servers: {}};
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(path, 'utf8'));
	} catch {
		throw new Error(`O arquivo de MCP está com JSON inválido: ${path}. Corrija ou apague o arquivo.`);
	}
	if (!isRecord(parsed) || !isRecord(parsed['servers'])) {
		throw new Error(`O arquivo de MCP precisa ter o formato {"servers": {"nome": {"command": "…"}}}: ${path}`);
	}
	const servers: Record<string, McpServerConfig> = {};
	for (const [name, raw] of Object.entries(parsed['servers'])) {
		if (!isRecord(raw) || typeof raw['command'] !== 'string' || !raw['command'].trim()) {
			throw new Error(`Servidor MCP "${name}" sem "command" válido em ${path}.`);
		}
		const args = Array.isArray(raw['args']) ? raw['args'].filter((arg): arg is string => typeof arg === 'string') : undefined;
		const env: Record<string, string> = {};
		if (isRecord(raw['env'])) {
			for (const [key, value] of Object.entries(raw['env'])) {
				if (typeof value === 'string') env[key] = value;
			}
		}
		servers[name] = {
			command: raw['command'],
			...(args && args.length > 0 ? {args} : {}),
			...(Object.keys(env).length > 0 ? {env} : {}),
			...(raw['disabled'] === true ? {disabled: true} : {}),
		};
	}
	return {servers};
}

export function saveMcpConfig(config: McpConfig, path = mcpConfigPath()): void {
	mkdirSync(dirname(path), {recursive: true});
	// Write then rename, so a crash never leaves a half-written config.
	const temp = `${path}.tmp`;
	writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, {encoding: 'utf8', mode: 0o600});
	renameSync(temp, path);
}

/** Model-facing names allow [a-zA-Z0-9_-]; anything else becomes "_". */
function sanitize(part: string): string {
	return part.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function mcpToolName(server: string, tool: string): string {
	return `mcp__${sanitize(server)}__${sanitize(tool)}`;
}

type Pending = {
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
};

class McpConnection {
	readonly tools: McpToolInfo[] = [];
	connected = false;
	lastError: string | undefined;

	private child: ChildProcessWithoutNullStreams | undefined;
	private buffer = '';
	private nextId = 1;
	private readonly pending = new Map<number, Pending>();
	private closed = false;

	constructor(
		readonly name: string,
		private readonly config: McpServerConfig,
		private readonly options: Required<Pick<McpOptions, 'timeoutMs' | 'shutdownGraceMs'>> & Pick<McpOptions, 'cwd'>,
	) {}

	async connect(): Promise<void> {
		if (this.connected) return;
		this.closed = false;
		let child: ChildProcessWithoutNullStreams;
		try {
			child = spawn(this.config.command, this.config.args ?? [], {
				...(this.options.cwd ? {cwd: this.options.cwd} : {}),
				env: {...process.env, ...this.config.env},
				windowsHide: true,
				stdio: ['pipe', 'pipe', 'pipe'],
			});
		} catch (error) {
			throw new Error(`Não consegui iniciar o servidor MCP "${this.name}" (${this.config.command}): ${error instanceof Error ? error.message : String(error)}`);
		}
		this.child = child;
		child.stdout.setEncoding('utf8');
		child.stdout.on('data', (chunk: string) => this.onData(chunk));
		// stderr is drained so a chatty server cannot block on a full pipe.
		// Its content is dropped on purpose: it may echo secrets from env.
		child.stderr.on('data', () => {});
		child.stdin.on('error', () => {});
		child.on('error', error => {
			this.failAll(`o servidor MCP "${this.name}" não iniciou (${this.config.command}): ${error.message}. Confira se o comando existe e está no PATH.`);
		});
		child.on('exit', code => {
			const wasConnected = this.connected;
			this.connected = false;
			this.tools.length = 0;
			if (!this.closed) {
				this.failAll(`o servidor MCP "${this.name}" encerrou${code === null ? '' : ` (código ${code})`}${wasConnected ? ' no meio do uso' : ' antes de conectar'}.`);
			}
		});

		try {
			await this.request('initialize', {
				protocolVersion: PROTOCOL_VERSION,
				capabilities: {},
				clientInfo: {name: 'rune', version: VERSION},
			});
			this.notify('notifications/initialized');
			this.tools.length = 0;
			let cursor: string | undefined;
			for (let page = 0; page < 20; page += 1) {
				const result = await this.request('tools/list', cursor ? {cursor} : {});
				const list = isRecord(result) && Array.isArray(result['tools']) ? result['tools'] : [];
				for (const raw of list) {
					if (!isRecord(raw) || typeof raw['name'] !== 'string') continue;
					this.tools.push({
						server: this.name,
						name: raw['name'],
						fullName: mcpToolName(this.name, raw['name']),
						description: typeof raw['description'] === 'string' ? raw['description'] : '',
						inputSchema: isRecord(raw['inputSchema']) ? raw['inputSchema'] : {type: 'object', properties: {}},
					});
				}
				cursor = isRecord(result) && typeof result['nextCursor'] === 'string' ? result['nextCursor'] : undefined;
				if (!cursor) break;
			}
			this.connected = true;
			this.lastError = undefined;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.lastError = message;
			await this.close();
			throw error instanceof Error ? error : new Error(message);
		}
	}

	async call(tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
		if (!this.connected) {
			throw new Error(`O servidor MCP "${this.name}" não está conectado${this.lastError ? `: ${this.lastError}` : '.'} Use /mcp para ver o estado.`);
		}
		const result = await this.request('tools/call', {name: tool, arguments: args}, signal);
		const content = isRecord(result) && Array.isArray(result['content']) ? result['content'] : [];
		const parts = content.map(item => {
			if (isRecord(item) && item['type'] === 'text' && typeof item['text'] === 'string') return item['text'];
			return JSON.stringify(item);
		});
		const text = parts.join('\n').trim();
		if (isRecord(result) && result['isError'] === true) {
			throw new Error(`A ferramenta MCP "${this.name}/${tool}" devolveu erro: ${text || '(sem detalhe)'}`);
		}
		return clip(text || '(sem saída)');
	}

	/** Clean shutdown: close stdin, wait a bit, then SIGTERM/SIGKILL. Never throws. */
	async close(): Promise<void> {
		this.closed = true;
		this.connected = false;
		this.tools.length = 0;
		this.failAll(`o servidor MCP "${this.name}" foi desligado.`);
		const child = this.child;
		this.child = undefined;
		if (!child || child.exitCode !== null || child.killed) return;
		await new Promise<void>(resolveClose => {
			let done = false;
			const finish = () => {
				if (!done) {
					done = true;
					resolveClose();
				}
			};
			child.once('exit', finish);
			try {
				child.stdin.end();
			} catch {
				// Already gone; the timers below still settle this.
			}
			setTimeout(() => {
				try {
					child.kill('SIGTERM');
				} catch {
					// Ignore: SIGKILL timer is the backstop.
				}
			}, Math.min(250, this.options.shutdownGraceMs)).unref?.();
			setTimeout(() => {
				try {
					child.kill('SIGKILL');
				} catch {
					// Nothing left to kill.
				}
				finish();
			}, this.options.shutdownGraceMs).unref?.();
		});
	}

	private onData(chunk: string): void {
		this.buffer += chunk;
		let newline = this.buffer.indexOf('\n');
		while (newline >= 0) {
			const line = this.buffer.slice(0, newline).trim();
			this.buffer = this.buffer.slice(newline + 1);
			if (line) this.onLine(line);
			newline = this.buffer.indexOf('\n');
		}
	}

	private onLine(line: string): void {
		let message: unknown;
		try {
			message = JSON.parse(line);
		} catch {
			return; // A server printing logs to stdout must not break the client.
		}
		if (!isRecord(message) || typeof message['id'] !== 'number') return; // Notifications/requests from the server are ignored.
		const pending = this.pending.get(message['id']);
		if (!pending) return;
		this.pending.delete(message['id']);
		clearTimeout(pending.timer);
		if (isRecord(message['error'])) {
			const detail = typeof message['error']['message'] === 'string' ? message['error']['message'] : 'erro desconhecido';
			pending.reject(new Error(`O servidor MCP "${this.name}" devolveu erro: ${detail}`));
		} else {
			pending.resolve(message['result']);
		}
	}

	private failAll(reason: string): void {
		if (this.pending.size === 0) {
			if (!this.closed) this.lastError = reason;
			return;
		}
		this.lastError = reason;
		for (const pending of this.pending.values()) {
			clearTimeout(pending.timer);
			pending.reject(new Error(`Falha no MCP: ${reason}`));
		}
		this.pending.clear();
	}

	private send(payload: Record<string, unknown>): void {
		if (!this.child || this.child.stdin.destroyed) {
			throw new Error(`O servidor MCP "${this.name}" não está conectado. Use /mcp para ver o estado.`);
		}
		this.child.stdin.write(`${JSON.stringify(payload)}\n`);
	}

	private notify(method: string, params?: Record<string, unknown>): void {
		try {
			this.send({jsonrpc: '2.0', method, ...(params ? {params} : {})});
		} catch {
			// The next request surfaces the real error.
		}
	}

	private request(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
		const id = this.nextId;
		this.nextId += 1;
		return new Promise((resolveRequest, rejectRequest) => {
			if (signal?.aborted) {
				rejectRequest(new Error('Cancelado: o usuário interrompeu antes desta ação.'));
				return;
			}
			const timer = setTimeout(() => {
				this.pending.delete(id);
				this.notify('notifications/cancelled', {requestId: id, reason: 'timeout'});
				rejectRequest(new Error(`O servidor MCP "${this.name}" demorou mais de ${this.options.timeoutMs >= 1000 ? `${Math.round(this.options.timeoutMs / 1000)} s` : `${this.options.timeoutMs} ms`} para responder (${method}) e a chamada foi cancelada.`));
			}, this.options.timeoutMs);
			const onAbort = () => {
				if (!this.pending.delete(id)) return;
				clearTimeout(timer);
				this.notify('notifications/cancelled', {requestId: id, reason: 'cancelado pelo usuário'});
				rejectRequest(new Error('Cancelado: o usuário interrompeu esta ação.'));
			};
			signal?.addEventListener('abort', onAbort, {once: true});
			this.pending.set(id, {
				resolve: value => {
					signal?.removeEventListener('abort', onAbort);
					resolveRequest(value);
				},
				reject: error => {
					signal?.removeEventListener('abort', onAbort);
					rejectRequest(error);
				},
				timer,
			});
			try {
				this.send({jsonrpc: '2.0', id, method, params});
			} catch (error) {
				this.pending.delete(id);
				clearTimeout(timer);
				rejectRequest(error instanceof Error ? error : new Error(String(error)));
			}
		});
	}
}

export class McpManager {
	private config: McpConfig;
	private readonly connections = new Map<string, McpConnection>();
	private readonly configPath: string;
	private readonly timeoutMs: number;
	private readonly shutdownGraceMs: number;
	private readonly cwd: string | undefined;

	/** Pass a config to skip the file (tests); otherwise ~/.rune/mcp.json is read lazily on connectAll/reload. */
	constructor(config?: McpConfig, options: McpOptions = {}) {
		this.configPath = options.configPath ?? mcpConfigPath();
		this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.shutdownGraceMs = options.shutdownGraceMs ?? 1500;
		this.cwd = options.cwd;
		this.config = config ?? {servers: {}};
		if (!config) {
			try {
				this.config = loadMcpConfig(this.configPath);
			} catch (error) {
				// A broken mcp.json must not stop RUNE from starting; /mcp shows it.
				this.loadError = error instanceof Error ? error.message : String(error);
			}
		}
	}

	/** Set when mcp.json exists but cannot be parsed. */
	loadError: string | undefined;

	reload(): void {
		this.loadError = undefined;
		try {
			this.config = loadMcpConfig(this.configPath);
		} catch (error) {
			this.loadError = error instanceof Error ? error.message : String(error);
			this.config = {servers: {}};
		}
	}

	/** Connects every enabled server. One dead server never takes the others (or RUNE) down. */
	async connectAll(): Promise<McpServerStatus[]> {
		await Promise.all(
			Object.entries(this.config.servers)
				.filter(([, server]) => !server.disabled)
				.map(async ([name]) => {
					try {
						await this.connect(name);
					} catch {
						// Recorded in the server status; connectAll itself does not throw.
					}
				}),
		);
		return this.listServers();
	}

	async connect(name: string): Promise<void> {
		const server = this.config.servers[name];
		if (!server) throw new Error(`Servidor MCP "${name}" não existe em ${this.configPath}.`);
		if (server.disabled) throw new Error(`O servidor MCP "${name}" está desligado (disabled) em ${this.configPath}.`);
		let connection = this.connections.get(name);
		if (!connection) {
			connection = new McpConnection(name, server, {
				timeoutMs: this.timeoutMs,
				shutdownGraceMs: this.shutdownGraceMs,
				...(this.cwd ? {cwd: this.cwd} : {}),
			});
			this.connections.set(name, connection);
		}
		await connection.connect();
	}

	async disconnect(name: string): Promise<void> {
		const connection = this.connections.get(name);
		this.connections.delete(name);
		await connection?.close();
	}

	/** Persists disabled=true in mcp.json and stops the process now. */
	async disable(name: string): Promise<void> {
		const server = this.config.servers[name];
		if (!server) throw new Error(`Servidor MCP "${name}" não existe em ${this.configPath}.`);
		server.disabled = true;
		saveMcpConfig(this.config, this.configPath);
		await this.disconnect(name);
	}

	/** Persists disabled=false. Does not connect; call connect(name) or connectAll(). */
	enable(name: string): void {
		const server = this.config.servers[name];
		if (!server) throw new Error(`Servidor MCP "${name}" não existe em ${this.configPath}.`);
		delete server.disabled;
		saveMcpConfig(this.config, this.configPath);
		// Drop the stale connection so an old error does not outlive the enable.
		if (!this.connections.get(name)?.connected) this.connections.delete(name);
	}

	listServers(): McpServerStatus[] {
		return Object.entries(this.config.servers).map(([name, server]) => {
			const connection = this.connections.get(name);
			return {
				name,
				command: server.command,
				disabled: server.disabled === true,
				connected: connection?.connected ?? false,
				toolCount: connection?.tools.length ?? 0,
				...(connection?.lastError && !connection.connected ? {error: connection.lastError} : {}),
			};
		});
	}

	listTools(): McpToolInfo[] {
		return [...this.connections.values()].filter(connection => connection.connected).flatMap(connection => connection.tools);
	}

	async callTool(fullName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
		const info = this.listTools().find(tool => tool.fullName === fullName);
		if (!info) throw new Error(`Ferramenta MCP desconhecida ou servidor desligado: ${fullName}. Use /mcp para ver o que está conectado.`);
		const connection = this.connections.get(info.server);
		if (!connection) throw new Error(`O servidor MCP "${info.server}" não está conectado. Use /mcp para ver o estado.`);
		return connection.call(info.name, args, signal);
	}

	/**
	 * Tools ready to merge with the native ones. MCP tools are always
	 * mutating=true and always ask for approval: RUNE cannot know what a
	 * third-party server does with a call, so plan mode excludes them and
	 * the approval card shows server, tool and arguments.
	 */
	tools(): Tool[] {
		return this.listTools().map(info => ({
			name: info.fullName,
			description: `[MCP ${info.server}] ${info.description || info.name}`,
			parameters: info.inputSchema,
			mutating: true,
			precisaAprovar: () => true,
			summarize: args => {
				let shown = '';
				try {
					shown = JSON.stringify(args);
				} catch {
					shown = '(argumentos não exibíveis)';
				}
				if (shown.length > 400) shown = `${shown.slice(0, 400)}…`;
				return `MCP ${info.server}/${info.name} ${shown === '{}' ? '(sem argumentos)' : shown}`;
			},
			run: (args, _root, signal) => this.callTool(info.fullName, args, signal),
		}));
	}

	/** Stops every server process cleanly. Safe to call more than once. */
	async closeAll(): Promise<void> {
		const connections = [...this.connections.values()];
		this.connections.clear();
		await Promise.all(connections.map(connection => connection.close()));
	}
}

/** Plain-text status for /mcp in the TUI and web UI. Never includes env. */
export function renderMcpStatus(manager: McpManager): string {
	if (manager.loadError) return `MCP: ${manager.loadError}`;
	const servers = manager.listServers();
	if (servers.length === 0) {
		return `Nenhum servidor MCP configurado. Crie ${mcpConfigPath()} com {"servers": {"nome": {"command": "…", "args": ["…"]}}}.`;
	}
	const lines = servers.map(server => {
		const state = server.disabled
			? 'desligado'
			: server.connected
				? `conectado, ${server.toolCount} ferramenta${server.toolCount === 1 ? '' : 's'}`
				: `não conectado${server.error ? ` — ${server.error}` : ''}`;
		return `- ${server.name} (${server.command}): ${state}`;
	});
	const tools = manager.listTools();
	if (tools.length > 0) {
		lines.push('', 'Ferramentas:', ...tools.map(tool => `- ${tool.fullName}${tool.description ? ` — ${tool.description}` : ''}`));
	}
	return lines.join('\n');
}
