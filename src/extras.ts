import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {runTurn, type AgentEvent, type Approval} from './agent.js';
import {McpManager} from './mcp.js';
import {runeHome} from './store.js';
import {subagentTool} from './subagent.js';
import {TodoList, todoTool} from './todo.js';
import type {Tool} from './tools.js';
import type {AgentMode, Message, Provider} from './types.js';

/**
 * Assembles the per-turn extra tools (MCP servers, the todo list and the
 * subagent) shared by the TUI, the web UI and headless mode, so every
 * surface offers the same harness.
 */

let manager: McpManager | undefined;
let connecting: Promise<void> | undefined;

/** One MCP manager per process; connecting never blocks opening the RUNE. */
export function mcpManager(cwd: string): McpManager {
	manager ??= new McpManager(undefined, {cwd, timeoutMs: 8_000});
	return manager;
}

export async function ensureMcp(cwd: string): Promise<McpManager> {
	const current = mcpManager(cwd);
	connecting ??= current.connectAll().then(() => undefined).catch(() => undefined);
	await connecting;
	return current;
}

export async function closeMcp(): Promise<void> {
	await manager?.closeAll().catch(() => undefined);
	manager = undefined;
	connecting = undefined;
}

/** Todo lists persist per session, next to the checkpoints. */
export function todoFor(sessionId: string): TodoList {
	if (!/^[0-9a-z-]+$/.test(sessionId)) return new TodoList();
	const folder = join(runeHome(), 'todos');
	mkdirSync(folder, {recursive: true});
	return new TodoList(join(folder, `${sessionId}.json`));
}

export type ExtraToolsOptions = {
	sessionId: string;
	provider: Provider;
	model: string;
	mode: AgentMode;
	root: string;
	signal: AbortSignal;
	approve: Approval;
	onEvent: (event: AgentEvent) => void;
	onBeforeWrite?: (path: string) => void;
	depth?: number;
};

export async function buildExtraTools(options: ExtraToolsOptions): Promise<{tools: Tool[]; todo: TodoList; mcp: McpManager}> {
	const mcp = await ensureMcp(options.root);
	const todo = todoFor(options.sessionId);
	const base = todoTool(todo);
	const wrappedTodo: Tool = {
		...base,
		run: async (args, root, signal, runOptions) => {
			const output = await base.run(args, root, signal, runOptions);
			options.onEvent({type: 'todo', text: todo.render()});
			return output;
		},
	};
	const tools: Tool[] = [...mcp.tools(), wrappedTodo];
	if ((options.depth ?? 0) < 1) {
		tools.push(subagentTool({
			getApprove: () => options.approve,
			execute: async context => {
				const child = await buildExtraTools({...options, depth: 1, approve: context.approve, signal: context.signal});
				const added: Message[] = [];
				await runTurn({
					provider: options.provider,
					model: options.model,
					mode: options.mode,
					history: [{role: 'user', content: context.task}],
					root: options.root,
					signal: context.signal,
					approve: context.approve,
					extraTools: child.tools,
					depth: 1,
					...(options.onBeforeWrite ? {onBeforeWrite: options.onBeforeWrite} : {}),
					onEvent: event => {
						// Tool activity is visible; the child's prose returns as the result.
						if (event.type === 'tool' || event.type === 'todo' || event.type === 'usage') options.onEvent(event);
					},
					onMessage: message => added.push(message),
				});
				const text = added.filter(m => m.role === 'assistant' && m.content.trim()).map(m => m.content.trim()).join('\n\n');
				return text || '(subagente terminou sem texto)';
			},
		}));
	}
	return {tools, todo, mcp};
}
