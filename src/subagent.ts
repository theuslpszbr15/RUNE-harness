import type {Tool} from './tools.js';

/**
 * One isolated subagent task. The executor is injected (the integration
 * wires it to runTurn with a fresh history), so this module knows nothing
 * about providers or the agent loop and is testable without network.
 *
 * Safety shape:
 * - Maximum depth 1: a subagent cannot spawn another subagent.
 * - Approval is delegated to the parent through a callback; without one,
 *   every approval is denied.
 * - Timeout aborts the signal handed to the executor and returns even if
 *   the executor ignores it (an injected function cannot be killed).
 * - Only a clipped summary comes back to the parent.
 */

export type SubagentApprovalRequest = {name: string; summary: string; perigo?: string; foraDaPasta?: boolean};

/** Structurally the same shape as agent.ts Approval, without importing it. */
export type SubagentApproval = (request: SubagentApprovalRequest) => Promise<boolean>;

export type SubagentContext = {
	task: string;
	/** Depth of this subagent (1 for a child of the main agent). */
	depth: number;
	signal: AbortSignal;
	/** Ask the parent/user. Denied when no parent approval was provided. */
	approve: SubagentApproval;
	/** Always refused at depth 1; exists so executors can try and be told no. */
	runSubagent: (task: string, execute: SubagentExecutor) => Promise<SubagentResult>;
};

export type SubagentExecutor = (context: SubagentContext) => Promise<string>;

export type SubagentOptions = {
	task: string;
	execute: SubagentExecutor;
	approve?: SubagentApproval;
	/** Depth of the caller. The main agent is 0; a subagent runs at depth+1. */
	depth?: number;
	maxDepth?: number;
	timeoutMs?: number;
	/** Parent cancellation (user pressed stop). */
	signal?: AbortSignal;
	/** Cap for the summary returned to the parent. */
	maxResultChars?: number;
};

export type SubagentResult = {
	ok: boolean;
	/** Clipped result on success; short pt-BR explanation on failure. */
	text: string;
	error?: string;
	depth: number;
	durationMs: number;
	timedOut?: boolean;
};

const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_RESULT_CHARS = 4_000;

function clipResult(text: string, max: number): string {
	const clean = text.trim();
	if (!clean) return '(o subagente terminou sem devolver resultado)';
	if (clean.length <= max) return clean;
	return `${clean.slice(0, max)}\n[… resumo cortado: ${clean.length - max} caracteres a mais]`;
}

export async function runSubagent(options: SubagentOptions): Promise<SubagentResult> {
	const started = Date.now();
	const depth = (options.depth ?? 0) + 1;
	const maxDepth = options.maxDepth ?? 1;
	const fail = (error: string, timedOut = false): SubagentResult => ({
		ok: false,
		text: error,
		error,
		depth,
		durationMs: Date.now() - started,
		...(timedOut ? {timedOut: true} : {}),
	});

	if (!options.task.trim()) return fail('O subagente precisa de uma tarefa com texto.');
	if (depth > maxDepth) {
		return fail('Um subagente não pode criar outro subagente (profundidade máxima 1). Faça a tarefa direto ou devolva o que falta para o agente principal.');
	}
	if (options.signal?.aborted) return fail('Cancelado: o usuário interrompeu antes de o subagente começar.');

	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const controller = new AbortController();
	const onParentAbort = () => controller.abort();
	options.signal?.addEventListener('abort', onParentAbort, {once: true});

	let timedOut = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			timedOut = true;
			controller.abort();
			reject(new Error(`O subagente passou de ${timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} s` : `${timeoutMs} ms`} e foi encerrado. Divida a tarefa em partes menores.`));
		}, timeoutMs);
	});

	const approve: SubagentApproval = async request => {
		if (!options.approve) return false;
		try {
			// The card must make clear this ask comes from a subagent.
			return await options.approve({...request, summary: `[subagente] ${request.summary}`});
		} catch {
			return false;
		}
	};

	const context: SubagentContext = {
		task: options.task,
		depth,
		signal: controller.signal,
		approve,
		runSubagent: (task, execute) => runSubagent({
			task,
			execute,
			depth,
			maxDepth,
			timeoutMs,
			signal: controller.signal,
			...(options.approve ? {approve: options.approve} : {}),
			...(options.maxResultChars ? {maxResultChars: options.maxResultChars} : {}),
		}),
	};

	try {
		const text = await Promise.race([options.execute(context), timeout]);
		if (options.signal?.aborted) return fail('Cancelado: o usuário interrompeu o subagente.');
		return {
			ok: true,
			text: clipResult(text, options.maxResultChars ?? DEFAULT_MAX_RESULT_CHARS),
			depth,
			durationMs: Date.now() - started,
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (timedOut) return fail(message, true);
		if (options.signal?.aborted) return fail('Cancelado: o usuário interrompeu o subagente.');
		return fail(`O subagente falhou: ${message}`);
	} finally {
		clearTimeout(timer);
		options.signal?.removeEventListener('abort', onParentAbort);
	}
}

export type SubagentToolOptions = {
	execute: SubagentExecutor;
	/** Resolved per call, because approval belongs to the current turn/UI. */
	getApprove?: () => SubagentApproval | undefined;
	timeoutMs?: number;
	maxResultChars?: number;
};

/**
 * The subagent as a model tool. mutating=true keeps it out of plan mode;
 * spawning itself does not ask, because every mutating action inside the
 * subagent still goes through the parent's approval card.
 */
export function subagentTool(options: SubagentToolOptions): Tool {
	return {
		name: 'subagent',
		description: 'Delega uma tarefa isolada e bem delimitada para um subagente com contexto próprio (ex.: pesquisar uma parte do código e resumir). Ele não pode criar outro subagente e as ações dele pedem a mesma aprovação. Devolve só um resumo.',
		parameters: {
			type: 'object',
			properties: {
				task: {type: 'string', description: 'A tarefa completa e autossuficiente, com o que o resumo precisa conter.'},
			},
			required: ['task'],
		},
		mutating: true,
		precisaAprovar: () => false,
		summarize: args => `subagente: ${String(args['task'] ?? '').slice(0, 120)}`,
		async run(args, _root, signal) {
			const approve = options.getApprove?.();
			const result = await runSubagent({
				task: String(args['task'] ?? ''),
				execute: options.execute,
				signal,
				...(approve ? {approve} : {}),
				...(options.timeoutMs ? {timeoutMs: options.timeoutMs} : {}),
				...(options.maxResultChars ? {maxResultChars: options.maxResultChars} : {}),
			});
			return result.ok ? result.text : `Erro: ${result.text}`;
		},
	};
}
