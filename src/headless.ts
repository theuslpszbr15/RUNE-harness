import {resolve} from 'node:path';
import {runTurn, type AgentEvent, type Approval} from './agent.js';
import {CheckpointStore} from './checkpoint.js';
import {ReasoningCollector, withReasoning, type MessageWithReasoning} from './reasoning.js';
import {buildProvider, config, findSpec, isConnected} from './registry.js';
import {newSession, saveSession} from './sessions.js';
import {buildExtraTools, closeMcp} from './extras.js';
import {estimateCost} from './cost.js';
import type {AgentMode, Message, Usage} from './types.js';
import {pastaAtualSegura, resolverPastaTrabalho} from './workdir.js';

/**
 * Headless mode: `rune run "tarefa" [--model x] [--provider y] [--yes] [--json]`.
 * No TUI, no stdin prompt: stdout carries only the answer (or one JSON
 * object with --json), diagnostics go to stderr.
 *
 * Approval rule (same line as the TUI's auto/"sempre permitir"): without
 * --yes, anything that would ask is denied immediately — never a hang
 * waiting for input. With --yes, writes inside the working folder are
 * approved; bash, dangerous commands and paths outside the folder are
 * NEVER auto-approved, with or without --yes. Any denial fails the run
 * (exit 1) with the denied actions listed, so scripts notice.
 */

export const EXIT_OK = 0;
export const EXIT_TASK_ERROR = 1;
export const EXIT_USAGE = 2;

export const RUN_USAGE = `Uso: rune run "tarefa" [opções]

  Roda uma tarefa sem abrir a interface e imprime só a resposta.

  --model <id>       modelo (padrão: o salvo no /connect)
  --provider <id>    provedor (padrão: o salvo no /connect)
  --cwd <pasta>      pasta de trabalho (padrão: a atual)
  --plan             modo plano: só lê e pesquisa, não altera nada
  --yes, -y          aprova escritas dentro da pasta de trabalho
  --json             imprime um objeto JSON (ok, text, usage, denied, ...)
  -h, --help         mostra esta ajuda

  Sem --yes, ação que pediria aprovação é negada na hora (nunca trava
  esperando entrada) e a tarefa termina com código 1 listando o que foi
  negado. Com --yes, só escritas dentro da pasta são aprovadas: bash,
  comandos perigosos e caminhos fora da pasta nunca são aprovados
  automaticamente. Códigos de saída: 0 sucesso, 1 erro da tarefa ou ação
  negada, 2 uso errado.`;

export type RunOptions = {
	task: string;
	model?: string;
	provider?: string;
	cwd?: string;
	mode?: AgentMode;
	yes: boolean;
	json: boolean;
	help: boolean;
};

export type ParseResult = {ok: true; options: RunOptions} | {ok: false; error: string};

/** Parses the arguments after `run`: `rune run "corrija o teste" --yes`. */
export function parseRunArgs(args: string[]): ParseResult {
	const options: RunOptions = {task: '', yes: false, json: false, help: false};
	const words: string[] = [];
	for (let index = 0; index < args.length; index += 1) {
		const arg = args[index] ?? '';
		const [flag, inline] = arg.startsWith('--') && arg.includes('=')
			? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
			: [arg, undefined];
		const value = (name: string): string | undefined => {
			if (inline !== undefined) return inline || undefined;
			const next = args[index + 1];
			if (next === undefined || next.startsWith('--')) return undefined;
			index += 1;
			return next;
		};
		if (arg === '--') {
			words.push(...args.slice(index + 1));
			break;
		} else if (flag === '-h' || flag === '--help') options.help = true;
		else if (flag === '--yes' || flag === '-y') options.yes = true;
		else if (flag === '--json') options.json = true;
		else if (flag === '--plan') options.mode = 'plan';
		else if (flag === '--build') options.mode = 'build';
		else if (flag === '--model' || flag === '--provider' || flag === '--cwd' || flag === '--folder' || flag === '--mode') {
			const taken = value(flag);
			if (!taken) return {ok: false, error: `Falta o valor depois de ${flag}.`};
			if (flag === '--model') options.model = taken;
			else if (flag === '--provider') options.provider = taken;
			else if (flag === '--mode') {
				if (taken !== 'plan' && taken !== 'build') return {ok: false, error: `Modo inválido: ${taken} (use plan ou build).`};
				options.mode = taken;
			} else options.cwd = taken;
		} else if (arg.startsWith('-') && arg !== '-') {
			return {ok: false, error: `Opção desconhecida: ${arg}`};
		} else words.push(arg);
	}
	options.task = words.join(' ').trim();
	if (!options.help && !options.task) return {ok: false, error: 'Falta a tarefa: rune run "o que fazer" [opções].'};
	return {ok: true, options};
}

export type DeniedAction = {name: string; summary: string; reason: string};

export type HeadlessContext = {
	task: string;
	model?: string;
	provider?: string;
	cwd: string;
	mode?: AgentMode;
	yes: boolean;
	approve: Approval;
	onEvent: (event: AgentEvent) => void;
	warn: (message: string) => void;
	signal: AbortSignal;
};

export type HeadlessOutcome = {
	text: string;
	usage?: Usage;
	cost?: string;
	sessionId?: string;
	provider?: string;
	model?: string;
};

/** Injectable so tests run with no network and no provider configured. */
export type HeadlessExecutor = (context: HeadlessContext) => Promise<HeadlessOutcome>;

export class HeadlessError extends Error {
	constructor(message: string, readonly exitCode: typeof EXIT_TASK_ERROR | typeof EXIT_USAGE = EXIT_TASK_ERROR) {
		super(message);
		this.name = 'HeadlessError';
	}
}

function denialReason(request: {name: string; perigo?: string; foraDaPasta?: boolean}, yes: boolean): string {
	if (request.perigo) return `comando perigoso (${request.perigo}) nunca é aprovado automaticamente`;
	if (request.foraDaPasta) return 'caminho fora da pasta de trabalho nunca é aprovado automaticamente';
	if (request.name === 'bash') return 'bash nunca é aprovado automaticamente';
	return yes ? 'ação fora do que o --yes aprova' : 'sem --yes, ação que pede aprovação é negada no modo headless';
}

/** The approval function handed to the agent; records every denial. */
export function headlessApproval(yes: boolean, denied: DeniedAction[]): Approval {
	return async request => {
		const auto = yes && !request.perigo && !request.foraDaPasta && request.name !== 'bash';
		if (!auto) denied.push({name: request.name, summary: request.summary, reason: denialReason(request, yes)});
		return auto;
	};
}

export type HeadlessResult = {
	ok: boolean;
	exitCode: number;
	task: string;
	text: string;
	usage?: Usage;
	cost?: string;
	sessionId?: string;
	provider?: string;
	model?: string;
	denied: DeniedAction[];
	warnings: string[];
	error?: string;
};

/** Runs one task through the executor; printing is runHeadless's job. */
export async function executeHeadless(
	options: RunOptions,
	executor: HeadlessExecutor = defaultExecutor,
	deps: {cwd?: string; signal?: AbortSignal; onEvent?: (event: AgentEvent) => void} = {},
): Promise<HeadlessResult> {
	const denied: DeniedAction[] = [];
	const warnings: string[] = [];
	const base: HeadlessResult = {
		ok: false, exitCode: EXIT_TASK_ERROR, task: options.task, text: '', denied, warnings,
		...(options.provider ? {provider: options.provider} : {}),
		...(options.model ? {model: options.model} : {}),
	};
	const resolvida = resolverPastaTrabalho(options.cwd ?? deps.cwd ?? pastaAtualSegura());
	if (resolvida.aviso) warnings.push(resolvida.aviso);
	try {
		const outcome = await executor({
			task: options.task,
			...(options.model ? {model: options.model} : {}),
			...(options.provider ? {provider: options.provider} : {}),
			cwd: resolvida.root,
			...(options.mode ? {mode: options.mode} : {}),
			yes: options.yes,
			approve: headlessApproval(options.yes, denied),
			onEvent: event => deps.onEvent?.(event),
			warn: message => warnings.push(message),
			signal: deps.signal ?? new AbortController().signal,
		});
		const result: HeadlessResult = {
			...base,
			text: outcome.text,
			...(outcome.usage ? {usage: outcome.usage} : {}),
			...(outcome.cost ? {cost: outcome.cost} : {}),
			...(outcome.sessionId ? {sessionId: outcome.sessionId} : {}),
			...(outcome.provider ? {provider: outcome.provider} : {}),
			...(outcome.model ? {model: outcome.model} : {}),
		};
		if (denied.length > 0) {
			result.error = `${denied.length} ação(ões) negada(s) no modo headless: ${denied.map(item => `${item.summary} (${item.reason})`).join('; ')}.`;
			return result;
		}
		return {...result, ok: true, exitCode: EXIT_OK};
	} catch (error) {
		return {
			...base,
			exitCode: error instanceof HeadlessError ? error.exitCode : EXIT_TASK_ERROR,
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

export type HeadlessDeps = {
	execute?: HeadlessExecutor;
	stdout?: (text: string) => void;
	stderr?: (text: string) => void;
	cwd?: string;
	signal?: AbortSignal;
};

/**
 * Full `rune run` behavior minus process exit: returns the exit code.
 * stdout stays clean (answer only, or one JSON object); the rest is stderr.
 */
export async function runHeadless(args: string[], deps: HeadlessDeps = {}): Promise<number> {
	const stdout = deps.stdout ?? (text => void process.stdout.write(text));
	const stderr = deps.stderr ?? (text => void process.stderr.write(text));
	const parsed = parseRunArgs(args);
	if (!parsed.ok) {
		if (args.includes('--json')) {
			stdout(`${JSON.stringify({ok: false, exitCode: EXIT_USAGE, error: parsed.error}, null, 2)}\n`);
		}
		stderr(`${parsed.error}\n\n${RUN_USAGE}\n`);
		return EXIT_USAGE;
	}
	const {options} = parsed;
	if (options.help) {
		stdout(`${RUN_USAGE}\n`);
		return EXIT_OK;
	}
	const result = await executeHeadless(options, deps.execute ?? defaultExecutor, deps);
	if (options.json) {
		stdout(`${JSON.stringify(result, null, 2)}\n`);
		return result.exitCode;
	}
	if (result.text.trim()) stdout(`${result.text.trim()}\n`);
	for (const warning of result.warnings) stderr(`Aviso: ${warning}\n`);
	if (result.error) stderr(`Erro: ${result.error}\n`);
	return result.exitCode;
}

/**
 * Real executor: saved provider/model unless flags override, session and
 * checkpoints persisted like the TUI, reasoning saved with the messages.
 */
export const defaultExecutor: HeadlessExecutor = async context => {
	const cfg = config.read();
	const providerId = context.provider ?? cfg.provider;
	const model = context.model ?? cfg.model;
	const spec = providerId ? findSpec(providerId, cfg) : undefined;
	if (context.provider && !spec) {
		throw new HeadlessError(`Provedor desconhecido: ${context.provider}. Rode o RUNE e veja os provedores com /connect.`, EXIT_USAGE);
	}
	if (!spec || !model) {
		throw new HeadlessError('Nenhum provedor/modelo configurado. Abra o RUNE, conecte com /connect, ou passe --provider e --model.');
	}
	if (!isConnected(spec)) {
		throw new HeadlessError(`Falta conectar ${spec.label}. Abra o RUNE e conecte com /connect.`);
	}
	const session = newSession(context.cwd);
	const messages: MessageWithReasoning[] = [{role: 'user', content: context.task}];
	saveSession({...session, messages});
	const checkpoints = new CheckpointStore(session.id, {onWarn: context.warn});
	const turn = checkpoints.beginTurn({prompt: context.task, historyLength: 0});
	const collector = new ReasoningCollector();
	let usage: Usage | undefined;
	const provider = buildProvider(spec);
	const extras = await buildExtraTools({
		sessionId: session.id, provider, model, mode: context.mode ?? cfg.mode,
		root: context.cwd, signal: context.signal, approve: context.approve,
		onEvent: event => context.onEvent(event),
		onBeforeWrite: path => void checkpoints.beforeWrite(path, turn.id),
	});
	try {
	const added = await runTurn({
		extraTools: extras.tools,
		provider,
		model,
		mode: context.mode ?? cfg.mode,
		history: messages,
		root: context.cwd,
		signal: context.signal,
		approve: context.approve,
		onBeforeWrite: path => void checkpoints.beforeWrite(path, turn.id),
		onEvent: event => {
			if (event.type === 'thinking') collector.push(event.text);
			else if (event.type === 'retry') collector.reset(); // Discarded step, discarded reasoning.
			else if (event.type === 'usage') usage = {input: (usage?.input ?? 0) + event.usage.input, output: (usage?.output ?? 0) + event.usage.output};
			context.onEvent(event);
		},
		onMessage: (message: Message) => {
			// Reasoning belongs to the assistant step that just finished.
			const saved = message.role === 'assistant' ? withReasoning(message, collector.take()) : message;
			if (message.role !== 'assistant') collector.reset();
			messages.push(saved);
			saveSession({...session, messages});
		},
	});
	const text = [...added].reverse().find(message => message.role === 'assistant' && message.content.trim())?.content ?? '';
	const cost = usage ? estimateCost(model, spec.id, usage, {spec}) : null;
	return {text, ...(usage ? {usage} : {}), ...(cost ? {cost: cost.label} : {}), sessionId: session.id, provider: spec.id, model};
	} finally {
		await closeMcp();
	}
};
