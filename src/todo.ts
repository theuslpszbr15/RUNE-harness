import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import type {Tool} from './tools.js';

/**
 * The agent's task list for the current session. In memory by default;
 * pass a file path (e.g. inside the session folder under ~/.rune) to
 * persist it as JSON across restarts.
 */

export type TodoStatus = 'pending' | 'in_progress' | 'completed';

export type TodoItem = {
	id: string;
	text: string;
	status: TodoStatus;
	createdAt: number;
	updatedAt: number;
};

const STATUSES: TodoStatus[] = ['pending', 'in_progress', 'completed'];

function isStatus(value: unknown): value is TodoStatus {
	return value === 'pending' || value === 'in_progress' || value === 'completed';
}

export class TodoList {
	private items: TodoItem[] = [];
	private nextId = 1;

	constructor(private readonly filePath?: string) {
		if (filePath && existsSync(filePath)) {
			try {
				const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
				if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
					const record = parsed as Record<string, unknown>;
					if (Array.isArray(record['items'])) {
						this.items = record['items'].filter((item): item is TodoItem => {
							if (typeof item !== 'object' || item === null) return false;
							const candidate = item as Record<string, unknown>;
							return typeof candidate['id'] === 'string' && typeof candidate['text'] === 'string' && isStatus(candidate['status']);
						}).map(item => ({
							id: item.id,
							text: item.text,
							status: item.status,
							createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
							updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : 0,
						}));
					}
					if (typeof record['nextId'] === 'number' && record['nextId'] > 0) this.nextId = Math.floor(record['nextId']);
				}
			} catch {
				// A corrupt todo file must not stop the session; start empty.
				this.items = [];
				this.nextId = 1;
			}
		}
	}

	add(text: string, status: TodoStatus = 'pending'): TodoItem {
		const clean = text.trim();
		if (!clean) throw new Error('A tarefa precisa de um texto.');
		if (!isStatus(status)) throw new Error(`Estado de tarefa inválido: ${String(status)}. Use pending, in_progress ou completed.`);
		const now = Date.now();
		const item: TodoItem = {id: `t${this.nextId}`, text: clean, status, createdAt: now, updatedAt: now};
		this.nextId += 1;
		if (status === 'in_progress') this.demoteOthers(item.id);
		this.items.push(item);
		this.save();
		return {...item};
	}

	update(id: string, changes: {text?: string; status?: TodoStatus}): TodoItem {
		const item = this.items.find(candidate => candidate.id === id);
		if (!item) throw new Error(`Tarefa não encontrada: ${id}. Use a lista atual para ver os ids.`);
		if (changes.text !== undefined) {
			const clean = changes.text.trim();
			if (!clean) throw new Error('A tarefa precisa de um texto.');
			item.text = clean;
		}
		if (changes.status !== undefined) {
			if (!isStatus(changes.status)) throw new Error(`Estado de tarefa inválido: ${String(changes.status)}. Use pending, in_progress ou completed.`);
			item.status = changes.status;
			// One thing at a time: starting a task pauses the previous one.
			if (changes.status === 'in_progress') this.demoteOthers(item.id);
		}
		item.updatedAt = Date.now();
		this.save();
		return {...item};
	}

	remove(id: string): boolean {
		const before = this.items.length;
		this.items = this.items.filter(item => item.id !== id);
		if (this.items.length === before) return false;
		this.save();
		return true;
	}

	/** Clears everything, or only completed tasks with clear(true). */
	clear(completedOnly = false): number {
		const before = this.items.length;
		this.items = completedOnly ? this.items.filter(item => item.status !== 'completed') : [];
		const removed = before - this.items.length;
		if (removed > 0) this.save();
		return removed;
	}

	list(status?: TodoStatus): TodoItem[] {
		return this.items.filter(item => !status || item.status === status).map(item => ({...item}));
	}

	counts(): Record<TodoStatus, number> {
		const counts: Record<TodoStatus, number> = {pending: 0, in_progress: 0, completed: 0};
		for (const item of this.items) counts[item.status] += 1;
		return counts;
	}

	/** Plain text for the TUI, the web UI and the model. */
	render(): string {
		if (this.items.length === 0) return 'Nenhuma tarefa na lista.';
		const done = this.counts().completed;
		const mark: Record<TodoStatus, string> = {pending: '[ ]', in_progress: '[~]', completed: '[x]'};
		return [
			`Tarefas (${done}/${this.items.length} concluídas):`,
			...this.items.map(item => `- ${mark[item.status]} ${item.id}: ${item.text}`),
		].join('\n');
	}

	private demoteOthers(exceptId: string): void {
		for (const item of this.items) {
			if (item.id !== exceptId && item.status === 'in_progress') {
				item.status = 'pending';
				item.updatedAt = Date.now();
			}
		}
	}

	private save(): void {
		if (!this.filePath) return;
		mkdirSync(dirname(this.filePath), {recursive: true});
		// Write then rename, so a crash never leaves a half-written list.
		const temp = `${this.filePath}.tmp`;
		writeFileSync(temp, `${JSON.stringify({nextId: this.nextId, items: this.items}, null, 2)}\n`, 'utf8');
		renameSync(temp, this.filePath);
	}
}

/**
 * The todo list as a model tool. It only touches the agent's own list,
 * never the project, so it does not ask for approval and works in plan
 * mode too (mutating=false).
 */
export function todoTool(todo: TodoList): Tool {
	return {
		name: 'todo',
		description: 'Gerencia tua lista de tarefas da sessão: action=add (text), update (id, status pending|in_progress|completed e/ou text), list ou clear. Marca uma tarefa como in_progress antes de começar e completed ao terminar; só uma fica in_progress por vez.',
		parameters: {
			type: 'object',
			properties: {
				action: {type: 'string', enum: ['add', 'update', 'list', 'clear']},
				text: {type: 'string', description: 'Texto da tarefa (add, ou novo texto no update).'},
				id: {type: 'string', description: 'Id da tarefa, ex.: t1 (update).'},
				status: {type: 'string', enum: STATUSES},
			},
			required: ['action'],
		},
		mutating: false,
		precisaAprovar: () => false,
		summarize: args => `tarefas: ${String(args['action'] ?? 'list')}${typeof args['text'] === 'string' ? ` "${args['text'].slice(0, 80)}"` : ''}`,
		async run(args) {
			const action = String(args['action'] ?? 'list');
			if (action === 'add') {
				todo.add(String(args['text'] ?? ''), isStatus(args['status']) ? args['status'] : 'pending');
			} else if (action === 'update') {
				todo.update(String(args['id'] ?? ''), {
					...(typeof args['text'] === 'string' ? {text: args['text']} : {}),
					...(isStatus(args['status']) ? {status: args['status']} : {}),
				});
			} else if (action === 'clear') {
				todo.clear(args['completedOnly'] === true);
			} else if (action !== 'list') {
				throw new Error(`Ação de tarefa desconhecida: ${action}. Use add, update, list ou clear.`);
			}
			return todo.render();
		},
	};
}
