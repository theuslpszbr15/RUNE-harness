import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {caminhoFora, inside, precisaAprovar, toolsFor, type Tool} from './tools.js';
import {ReasoningCollector, historyForModel, withReasoning} from './reasoning.js';
import {attachmentPlaceholder, supportsVision, visionFallbackMessage, type ImageAttachment} from './vision.js';
import {describeImagesViaBeaverNet, type DescribeImages} from './visionFallback.js';
import {parseTextToolCalls} from './providers/openai.js';
import {avaliarComando} from './perigo.js';
import {readMemory} from './memory.js';
import {resolverPastaTrabalho} from './workdir.js';
import {CorruptOutputError, RateLimitError, type AgentMode, type ChatResult, type Message, type Provider, type ToolCall, type Usage} from './types.js';

const MAX_STEPS = 25;
/** Rough character budget for the history sent on each step. */
const HISTORY_BUDGET = 320_000;
const OLD_TOOL_OUTPUT = 1_500;

export type ToolStatus = 'running' | 'done' | 'error' | 'denied';

export type AgentEvent =
	| {type: 'text'; text: string}
	| {type: 'thinking'; text: string}
	| {type: 'tool'; id: string; name: string; summary: string; status: ToolStatus; output?: string}
	| {type: 'todo'; text: string}
	| {type: 'notice'; text: string}
	| {type: 'usage'; usage: Usage}
	/** The step is being asked again; whatever was streamed for it must be discarded. */
	| {type: 'retry'; reason: string}
	| {type: 'waiting'; seconds: number};

export type Approval = (request: {name: string; summary: string; perigo?: string; foraDaPasta?: boolean}) => Promise<boolean>;

export type TurnOptions = {
	provider: Provider;
	model: string;
	mode: AgentMode;
	history: Message[];
	root: string;
	signal: AbortSignal;
	approve: Approval;
	onEvent: (event: AgentEvent) => void;
	/** Called with the absolute path right before write_file or edit_file touches it. */
	onBeforeWrite?: (path: string) => void;
	onMessage?: (message: Message) => void;
	/** MCP, todo and subagent tools assembled by the caller for this turn. */
	extraTools?: Tool[];
	/** Subagent depth: 0 is the main agent, 1 may not spawn another. */
	depth?: number;
	/** Injectable for tests: describes images when the model cannot see. */
	describeImages?: DescribeImages;
	/** Folder RUNE was opened in: the recovery target if the session folder died. */
	fallbackRoot?: string;
	/** Called when a dead session folder was swapped, so the caller can persist it. */
	onRootChange?: (root: string, aviso: string) => void;
};

/**
 * The session folder may have been deleted/moved since the last turn. Swap
 * it for an existing one before anything runs and tell the user — a dead
 * folder must never leave the chat without a terminal.
 */
export function garantirPasta(options: TurnOptions): void {
	const resolvida = resolverPastaTrabalho(options.root, options.fallbackRoot);
	if (!resolvida.morta) return;
	options.root = resolvida.root;
	options.onEvent({type: 'notice', text: resolvida.aviso ?? ''});
	options.onRootChange?.(resolvida.root, resolvida.aviso ?? '');
}

export function systemPrompt(mode: AgentMode, root: string): string {
	const rules = existsSync(join(root, 'AGENTS.md')) ? `\n\nRegras do projeto (AGENTS.md):\n${readFileSync(join(root, 'AGENTS.md'), 'utf8').slice(0, 8000)}` : '';
	const memory = readMemory();
	const memoryText = memory ? `\n\nO que o usuário pediu pra lembrar (vale pra todas as conversas):\n${memory}` : '';
	const modeText =
		mode === 'plan'
			? 'Você está em modo PLANO: só pode ler e pesquisar. Não altere nada; descreva o que faria.'
			: 'Você está em modo CONSTRUIR: pode ler, editar arquivos e rodar comandos.';
	return [
		'Você é o RUNE, um assistente de programação que trabalha no terminal do usuário.',
		'Em tarefas com vários passos, mantenha a lista com a ferramenta todo. Para uma subtarefa isolada e bem delimitada, você pode usar a ferramenta subagent; ferramentas mcp__* vêm de servidores MCP do usuário e pedem aprovação.',
		'Responda em português do Brasil, de forma curta e direta.',
		'Antes de afirmar que algo funciona, verifique rodando o comando ou lendo o resultado.',
		modeText,
		`Pasta de trabalho: ${root}. Você roda no PC do usuário: pode ler/escrever fora dessa pasta e rodar comandos no terminal, mas tudo fora da pasta e todo comando pedem aprovação dele mostrando o caminho/comando inteiro — nunca tente contornar isso.`,
		process.platform === 'win32'
			? 'Sistema: Windows. A ferramenta bash roda no Windows PowerShell 5.1: use ; entre comandos (não &&) e confira se um caminho existe antes de usar -Recurse.'
			: `Sistema: ${process.platform}`,
	].join('\n') + rules + memoryText;
}

/** Old tool output is the first thing to go when the history outgrows the model. */
export function fitHistory(messages: Message[], budget = HISTORY_BUDGET): Message[] {
	let size = messages.reduce((sum, message) => sum + message.content.length, 0);
	if (size <= budget) return messages;
	return messages.map((message, index) => {
		const isRecent = index >= messages.length - 6;
		if (size <= budget || isRecent || message.role !== 'tool' || message.content.length <= OLD_TOOL_OUTPUT) return message;
		size -= message.content.length - OLD_TOOL_OUTPUT;
		return {...message, content: `${message.content.slice(0, OLD_TOOL_OUTPUT)}\n[… saída antiga cortada]`};
	});
}

function parseArgs(call: ToolCall): Record<string, unknown> {
	if (!call.arguments.trim()) return {};
	const parsed: unknown = JSON.parse(call.arguments);
	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Os argumentos precisam ser um objeto.');
	return parsed as Record<string, unknown>;
}

async function executarAprovado(call: ToolCall, options: TurnOptions, tool: Tool, args: Record<string, unknown>, summary: string, allowOutside = false): Promise<string> {
	const {onEvent} = options;
	onEvent({type: 'tool', id: call.id, name: call.name, summary, status: 'running'});
	try {
		if ((call.name === 'write_file' || call.name === 'edit_file') && typeof args['path'] === 'string') {
			options.onBeforeWrite?.(inside(options.root, args['path'], allowOutside));
		}
		// Live shell output: the running card updates as the command prints.
		let live = '';
		const output = await tool.run(args, options.root, options.signal, {
			allowOutside,
			onOutput: chunk => {
				live = (live + chunk).slice(-4000);
				onEvent({type: 'tool', id: call.id, name: call.name, summary, status: 'running', output: live});
			},
		});
		onEvent({type: 'tool', id: call.id, name: call.name, summary, status: 'done', output});
		return output;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		onEvent({type: 'tool', id: call.id, name: call.name, summary, status: 'error', output: message});
		return `Erro: ${message}`;
	}
}

async function execute(call: ToolCall, options: TurnOptions, available: Map<string, Tool>): Promise<string> {
	const {onEvent} = options;
	const tool = available.get(call.name);
	if (!tool) {
		const known = [...toolsFor('build'), ...(options.extraTools ?? [])].some(item => item.name === call.name && item.mutating);
		const message = options.mode === 'plan' && known
			? `A ferramenta ${call.name} não está disponível no modo plano.`
			: `Ferramenta desconhecida: ${call.name}`;
		onEvent({type: 'tool', id: call.id, name: call.name, summary: call.name, status: 'error', output: message});
		return message;
	}

	// Folder deleted mid-session (between turns or between tool calls):
	// recover before summarizing/running, so approvals show the real path.
	garantirPasta(options);

	let args: Record<string, unknown>;
	try {
		args = parseArgs(call);
	} catch (error) {
		const message = `Argumentos inválidos: ${error instanceof Error ? error.message : String(error)}`;
		onEvent({type: 'tool', id: call.id, name: call.name, summary: call.name, status: 'error', output: message});
		return message;
	}

	const summary = tool.summarize(args, options.root);
	// Outside the working folder: always ask, showing the absolute path, and
	// never let "always allow" cover it (each outside path is its own decision).
	const fora = typeof args['path'] === 'string' ? caminhoFora(options.root, args['path']) : null;
	// Dangerous shell commands (forja's perigo.ts): some never run, others always ask,
	// even when the user enabled auto-approve / always-allow.
	if (call.name === 'bash' && typeof args['command'] === 'string') {
		const perigo = avaliarComando(args['command'], options.root);
		if (perigo?.nivel === 'bloqueado') {
			const message = `Comando bloqueado pelo RUNE: ${perigo.motivo}.`;
			onEvent({type: 'tool', id: call.id, name: call.name, summary, status: 'denied', output: message});
			return message;
		}
		if (perigo && !(await options.approve({name: call.name, summary, perigo: perigo.motivo}))) {
			onEvent({type: 'tool', id: call.id, name: call.name, summary, status: 'denied'});
			return 'O usuário negou esta ação. Pergunte o que ele prefere.';
		}
		if (perigo) {
			// Already approved above; do not ask twice below.
			return executarAprovado(call, options, tool, args, summary);
		}
	}
	if (precisaAprovar(tool, args, options.root) && !(await options.approve({name: call.name, summary, ...(fora ? {foraDaPasta: true} : {})}))) {
		onEvent({type: 'tool', id: call.id, name: call.name, summary, status: 'denied'});
		return 'O usuário negou esta ação. Pergunte o que ele prefere.';
	}

	return executarAprovado(call, options, tool, args, summary, Boolean(fora));
}

/**
 * `history` must already end with the user's new message. Returns the messages this turn added;
 * `onMessage` sees each one as it is added, so progress survives an interruption.
 */
export async function runTurn(options: TurnOptions): Promise<Message[]> {
	garantirPasta(options);
	const added: Message[] = [];
	const record = (message: Message) => {
		added.push(message);
		options.onMessage?.(message);
	};
	const available = new Map<string, Tool>();
	for (const tool of [...toolsFor(options.mode), ...(options.extraTools ?? [])]) {
		if (options.mode === 'plan' && tool.mutating) continue;
		available.set(tool.name, tool);
	}
	const tools = [...available.values()].map(({name, description, parameters}) => ({name, description, parameters}));
	const reasoning = new ReasoningCollector();

	// A text-only model is not a dead end for images: describe them once via
	// the free keyless vision model and send the description as text instead.
	let history = options.history;
	const lastWithImages = [...history].reverse().find(m => m.role === 'user' && m.images?.some(img => img.base64));
	if (lastWithImages?.images?.length && !supportsVision(options.model, {providerId: options.provider.id})) {
		const images: ImageAttachment[] = lastWithImages.images.filter(img => img.base64);
		options.onEvent({type: 'notice', text: visionFallbackMessage(options.model, {providerId: options.provider.id})});
		let description: string;
		try {
			description = await (options.describeImages ?? describeImagesViaBeaverNet)(images, lastWithImages.content, options.signal);
		} catch (error) {
			if (options.signal.aborted) throw error;
			const motivo = error instanceof Error ? error.message : String(error);
			throw new Error(
				`${options.model} não enxerga imagens e a descrição grátis pelo BeaverNet falhou (${motivo}). ` +
				`Tenta de novo em instantes, ou troca pra um modelo com visão com /models (ex.: DeepSeek V4.1 Flash no BeaverNet, gpt-4.1, claude-sonnet-4-5, gemini-2.5-flash) e reanexa a imagem.`,
			);
		}
		history = history.map(message =>
			message === lastWithImages
				? {...message, images: undefined, content: `${message.content}\n\n[Descrição da imagem anexada, feita pelo modelo de visão grátis do BeaverNet porque ${options.model} é só texto:\n${description}]`.trim()}
				: message,
		);
	}

	for (let step = 0; step < MAX_STEPS; step += 1) {
		if (options.signal.aborted) break;

		const raw: Message[] = [{role: 'system', content: systemPrompt(options.mode, options.root)}, ...history, ...added];
		// Images only ride on the newest user message: resending old ones burns
		// tokens every step, so older attachments become a text placeholder.
		const lastUser = raw.map((m, i) => (m.role === 'user' && m.images?.some(img => img.base64) ? i : -1)).filter(i => i >= 0).pop();
		const withImages = raw.map((message, index) => {
			if (!message.images?.length || index === lastUser) return message;
			const {images, ...rest} = message;
			return {...rest, content: `${message.content}\n${attachmentPlaceholder(images)}`.trim()};
		});
		const conversation = historyForModel(withImages);
		// Watchdog: a provider that goes silent (keyless queue, hung stream)
		// must never leave the UI mute. Heartbeat after 8s of silence, give up
		// after the idle limit with a sentence the user can act on.
		const idleLimit = Number(process.env['RUNE_IDLE_TIMEOUT_MS'] ?? 90_000);
		const ask = async (extra: Message[] = []): Promise<ChatResult> => {
			const local = new AbortController();
			let lastEvent = Date.now();
			let idleTimer: ReturnType<typeof setInterval> | undefined;
			const watchdog = new Promise<never>((_resolve, reject) => {
				idleTimer = setInterval(() => {
					const silent = Date.now() - lastEvent;
					if (silent >= idleLimit) {
						local.abort();
						reject(new Error(`O provedor parou de responder há ${Math.round(idleLimit / 1000)}s (fila ou conexão travada). Tenta de novo ou troca de provedor com /models.`));
					} else if (silent >= Number(process.env['RUNE_WAITING_AFTER_MS'] ?? 8_000)) {
						options.onEvent({type: 'waiting', seconds: Math.floor(silent / 1000)});
					}
				}, Math.max(50, Math.min(1_000, idleLimit / 3)));
			});
			try {
				return await Promise.race([
					options.provider.chat({
						model: options.model,
						messages: fitHistory([...conversation, ...extra]),
						tools,
						signal: AbortSignal.any([options.signal, local.signal]),
						onEvent: event => {
							lastEvent = Date.now();
							if (event.type === 'thinking') reasoning.push(event.text);
							options.onEvent(event);
						},
					}),
					watchdog,
				]);
			} finally {
				if (idleTimer) clearInterval(idleTimer);
			}
		};
		const sleep = async (ms: number) => {
			const end = Date.now() + ms;
			while (Date.now() < end && !options.signal.aborted) {
				await new Promise(resolve => setTimeout(resolve, Math.min(1_000, end - Date.now())));
			}
		};
		let result: ChatResult;
		let transientRetried = false;
		let rateRetries = 0;
		for (;;) {
			try {
				result = await ask();
				break;
			} catch (error) {
				if (options.signal.aborted) throw error;
				// 429 (keyless queue): wait the provider's own delay with a visible
				// countdown and try again, up to twice, instead of dying silent.
				if (error instanceof RateLimitError && rateRetries < 2 && error.retryAt - Date.now() <= 35_000) {
					const wait = Math.min(Math.max(error.retryAt - Date.now(), 1_000), 95_000);
					rateRetries += 1;
					const until = Date.now() + wait;
					while (Date.now() < until && !options.signal.aborted) {
						options.onEvent({type: 'retry', reason: `Fila ou limite do provedor (429): tentando de novo em ${Math.ceil((until - Date.now()) / 1000)}s…`});
						await sleep(1_000);
					}
					if (options.signal.aborted) throw error;
					continue;
				}
				const message = error instanceof Error ? error.message : String(error);
				const transient = error instanceof CorruptOutputError
					|| /\b(500|502|503|504)\b|conexão|DNS|fetch failed|socket|ECONNRESET|ETIMEDOUT|parou de responder/i.test(message);
				if (!transient || transientRetried) throw error;
				transientRetried = true;
				options.onEvent({type: 'retry', reason: error instanceof CorruptOutputError
					? 'O modelo devolveu texto corrompido; pedindo de novo.'
					: 'O provedor falhou ou travou; tentando de novo uma vez.'});
				await sleep(1_200);
				if (options.signal.aborted) throw error;
			}
		}
		// Cut off by the provider's token cap (keyless BeaverNet: 512 tokens
		// including reasoning) is not the end: keep asking for the rest and
		// stitch it, so the message always arrives whole.
		for (let cont = 0; cont < 10 && !options.signal.aborted && result.toolCalls.length === 0
			&& (result.finishReason === 'length' || result.finishReason === 'max_tokens'
				|| (result.text.includes('```rune-tool') && !result.text.includes('```\n', result.text.indexOf('```rune-tool') + 12))); cont += 1) {
			options.onEvent({type: 'notice', text: 'A resposta cortou no limite do provedor — continuando automaticamente de onde parou…'});
			let next: ChatResult;
			for (;;) {
				try {
					next = await ask([
						{role: 'assistant', content: result.text || '(resposta cortada antes de começar)'},
						{role: 'user', content: 'Continua exatamente de onde parou, sem repetir o que já foi dito e sem resumir. Se ainda não tinha começado a responder, responde direto, sem raciocinar muito.'},
					]);
					break;
				} catch (error) {
					// Continuations hit the keyless rate limit too: wait it out visibly.
					if (!(error instanceof RateLimitError) || options.signal.aborted) throw error;
					const wait = Math.min(Math.max(error.retryAt - Date.now(), 1_000), 95_000);
					options.onEvent({type: 'retry', reason: `Fila do provedor (429): continuando a resposta em ${Math.ceil(wait / 1000)}s…`});
					await sleep(wait);
				}
			}
			result = {
				text: result.text + next.text,
				toolCalls: next.toolCalls,
				...(next.finishReason ? {finishReason: next.finishReason} : {}),
				usage: result.usage || next.usage
					? {input: (result.usage?.input ?? 0) + (next.usage?.input ?? 0), output: (result.usage?.output ?? 0) + (next.usage?.output ?? 0)}
					: undefined,
			};
		}
		if (result.toolCalls.length === 0 && result.text.includes('```rune-tool')) {
			const parsed = parseTextToolCalls(result.text, tools);
			if (parsed.toolCalls.length > 0) result = {...result, text: parsed.text, toolCalls: parsed.toolCalls};
		}
		if ((result.finishReason === 'length' || result.finishReason === 'max_tokens') && result.toolCalls.length === 0) {
			const note = '\n\n…(cortou no limite do provedor mesmo continuando; manda "continua" que eu sigo daqui.)';
			options.onEvent({type: 'text', text: note});
			result = {...result, text: result.text + note};
		}
		if (result.usage) options.onEvent({type: 'usage', usage: result.usage});

		record(withReasoning({role: 'assistant', content: result.text, ...(result.toolCalls.length > 0 ? {toolCalls: result.toolCalls} : {})}, reasoning.take()));
		if (result.toolCalls.length === 0) return added;

		// Every tool call needs an answer, or the next request is rejected by the API.
		for (const call of result.toolCalls) {
			const output = options.signal.aborted ? 'Cancelado: o usuário interrompeu antes desta ação.' : await execute(call, options, available);
			record({role: 'tool', content: output, toolCallId: call.id, name: call.name});
		}
	}

	if (!options.signal.aborted) {
		const note = `Parei após ${MAX_STEPS} passos. Diga "continue" para seguir.`;
		options.onEvent({type: 'text', text: `\n${note}`});
		record({role: 'assistant', content: note});
	}
	return added;
}
