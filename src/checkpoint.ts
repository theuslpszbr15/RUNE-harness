import {chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {basename, dirname, isAbsolute, join, resolve, sep} from 'node:path';
import {runeHome} from './store.js';
import {arquivoSensivel} from './tools.js';

/**
 * Persistent undo checkpoints: before write_file/edit_file touches a file,
 * the previous content (or the fact it did not exist) is copied under
 * ~/.rune/checkpoints/<session>/, so /undo survives closing the RUNE.
 * Secrets are never copied: a .env snapshot on disk would be a second secret.
 */

export const CHECKPOINT_LIMITS = {
	/** Same depth as the in-memory undo stack (20 turns). */
	maxTurns: 20,
	maxSnapshots: 200,
	maxBytes: 50 * 1024 * 1024,
	/** Bigger than this is not snapshotted; the write still happens, undo just cannot cover it. */
	maxFileBytes: 2 * 1024 * 1024,
};

export type CheckpointOptions = {
	/** Defaults to runeHome(); tests pass a temp folder. */
	home?: string;
	maxTurns?: number;
	maxSnapshots?: number;
	maxBytes?: number;
	maxFileBytes?: number;
	/** User-facing warning (pt-BR) when a snapshot is refused. */
	onWarn?: (message: string) => void;
};

export type CheckpointEntry = {
	id: string;
	/** Absolute path the snapshot came from; restore only ever writes here. */
	path: string;
	existed: boolean;
	/** Blob file name inside the blobs folder; absent when the file did not exist. */
	blob?: string;
	size: number;
	mode?: number;
	createdAt: string;
};

export type CheckpointTurn = {
	id: string;
	createdAt: string;
	/** The prompt that started the turn, so undo can put it back in the composer. */
	prompt?: string;
	/** Session message count before the turn, so undo can truncate the history. */
	historyLength?: number;
	entries: CheckpointEntry[];
};

export type SnapshotResult =
	| {ok: true; path: string; existed: boolean; deduped?: boolean}
	| {ok: false; path: string; reason: 'segredo' | 'grande' | 'pasta' | 'link' | 'erro'; message: string};

export type UndoResult = {
	turnId: string;
	restored: number;
	prompt?: string;
	historyLength?: number;
	errors: {path: string; message: string}[];
};

type Index = {version: 1; seq: number; turns: CheckpointTurn[]};

/** Same id shape as sessions.ts: clock-made, cannot escape the folder. */
function validSessionId(id: string): boolean {
	return /^[0-9a-z-]+$/.test(id);
}

/** arquivoSensivel plus "*.env" and "*secret*" names, which tools.ts does not cover. */
export function ehSegredo(path: string): boolean {
	const nome = basename(path).toLowerCase();
	return arquivoSensivel(path) || nome.endsWith('.env') || nome.includes('secret');
}

export function checkpointDir(sessionId: string, home: string = runeHome()): string {
	if (!validSessionId(sessionId)) throw new Error(`Id de sessão inválido: ${sessionId}`);
	return join(home, 'checkpoints', sessionId);
}

function isEntry(value: unknown): value is CheckpointEntry {
	if (typeof value !== 'object' || value === null) return false;
	const entry = value as Record<string, unknown>;
	return typeof entry['id'] === 'string' && typeof entry['path'] === 'string'
		&& typeof entry['existed'] === 'boolean' && typeof entry['size'] === 'number'
		&& (entry['blob'] === undefined || typeof entry['blob'] === 'string');
}

function isTurn(value: unknown): value is CheckpointTurn {
	if (typeof value !== 'object' || value === null) return false;
	const turn = value as Record<string, unknown>;
	return typeof turn['id'] === 'string' && Array.isArray(turn['entries']);
}

export class CheckpointStore {
	readonly dir: string;
	private readonly limits: typeof CHECKPOINT_LIMITS;
	private readonly onWarn?: (message: string) => void;

	constructor(sessionId: string, options: CheckpointOptions = {}) {
		this.dir = checkpointDir(sessionId, options.home);
		this.limits = {
			maxTurns: options.maxTurns ?? CHECKPOINT_LIMITS.maxTurns,
			maxSnapshots: options.maxSnapshots ?? CHECKPOINT_LIMITS.maxSnapshots,
			maxBytes: options.maxBytes ?? CHECKPOINT_LIMITS.maxBytes,
			maxFileBytes: options.maxFileBytes ?? CHECKPOINT_LIMITS.maxFileBytes,
		};
		this.onWarn = options.onWarn;
	}

	private get indexPath(): string {
		return join(this.dir, 'index.json');
	}

	private get blobsDir(): string {
		return join(this.dir, 'blobs');
	}

	/** Reloaded on every operation: another instance (TUI + web) may have written meanwhile. */
	private load(): Index {
		if (!existsSync(this.indexPath)) return {version: 1, seq: 0, turns: []};
		try {
			const raw = JSON.parse(readFileSync(this.indexPath, 'utf8')) as Partial<Index>;
			const turns = (Array.isArray(raw.turns) ? raw.turns : [])
				.filter(isTurn)
				.map(turn => ({...turn, entries: turn.entries.filter(isEntry)}));
			return {version: 1, seq: typeof raw.seq === 'number' ? raw.seq : 0, turns};
		} catch {
			// A corrupt index must not block writing; keep it aside and start clean.
			try {
				renameSync(this.indexPath, `${this.indexPath}.corrompido`);
			} catch { /* best effort */ }
			this.onWarn?.('O índice de checkpoints estava corrompido e foi refeito; o /undo antigo foi perdido.');
			return {version: 1, seq: 0, turns: []};
		}
	}

	private save(index: Index): void {
		mkdirSync(this.blobsDir, {recursive: true, mode: 0o700});
		const temp = `${this.indexPath}.tmp`;
		writeFileSync(temp, `${JSON.stringify(index, null, 2)}\n`, {encoding: 'utf8', mode: 0o600});
		renameSync(temp, this.indexPath);
	}

	private nextId(index: Index, prefix: string): string {
		index.seq += 1;
		return `${prefix}${Date.now().toString(36)}-${index.seq}`;
	}

	private removeBlob(entry: CheckpointEntry): void {
		if (entry.blob && /^[0-9a-z-]+\.bin$/.test(entry.blob)) {
			rmSync(join(this.blobsDir, entry.blob), {force: true});
		}
	}

	/** Drops whole oldest turns until inside the limits; the kept turn is never dropped. */
	private pruneIndex(index: Index, keepTurnId?: string): void {
		const totals = () => ({
			entries: index.turns.reduce((sum, turn) => sum + turn.entries.length, 0),
			bytes: index.turns.reduce((sum, turn) => sum + turn.entries.reduce((inner, entry) => inner + entry.size, 0), 0),
		});
		for (;;) {
			const {entries, bytes} = totals();
			if (index.turns.length <= this.limits.maxTurns && entries <= this.limits.maxSnapshots && bytes <= this.limits.maxBytes) return;
			const oldest = index.turns.find(turn => turn.id !== keepTurnId);
			if (!oldest) return; // Only the current turn left: undo integrity wins over the cap.
			for (const entry of oldest.entries) this.removeBlob(entry);
			index.turns = index.turns.filter(turn => turn.id !== oldest.id);
		}
	}

	/** Call when a prompt starts, even if it ends up changing no file. */
	beginTurn(meta: {prompt?: string; historyLength?: number} = {}): CheckpointTurn {
		const index = this.load();
		const turn: CheckpointTurn = {
			id: this.nextId(index, 't'),
			createdAt: new Date().toISOString(),
			...(meta.prompt !== undefined ? {prompt: meta.prompt} : {}),
			...(meta.historyLength !== undefined ? {historyLength: meta.historyLength} : {}),
			entries: [],
		};
		index.turns.push(turn);
		this.pruneIndex(index, turn.id);
		this.save(index);
		return turn;
	}

	/**
	 * Snapshot the file as it is right now. Wire to TurnOptions.onBeforeWrite.
	 * Refusals (secret, too big, folder, symlink) never block the write; they
	 * only mean undo cannot restore that file, and onWarn tells the user.
	 */
	beforeWrite(path: string, turnId?: string): SnapshotResult {
		const target = resolve(path);
		const refuse = (reason: 'segredo' | 'grande' | 'pasta' | 'link' | 'erro', message: string): SnapshotResult => {
			this.onWarn?.(message);
			return {ok: false, path: target, reason, message};
		};
		if (ehSegredo(target)) {
			return refuse('segredo', `Sem checkpoint de ${basename(target)}: arquivo sensível nunca é copiado pro undo, então o /undo não restaura ele.`);
		}
		const index = this.load();
		let turn = turnId ? index.turns.find(item => item.id === turnId) : index.turns.at(-1);
		if (!turn) {
			turn = {id: this.nextId(index, 't'), createdAt: new Date().toISOString(), entries: []};
			index.turns.push(turn);
		}
		// First state of the turn wins, like the in-memory Map did.
		const existing = turn.entries.find(entry => entry.path === target);
		if (existing) return {ok: true, path: target, existed: existing.existed, deduped: true};

		let stat;
		try {
			stat = lstatSync(target);
		} catch {
			turn.entries.push({id: this.nextId(index, 'e'), path: target, existed: false, size: 0, createdAt: new Date().toISOString()});
			this.pruneIndex(index, turn.id);
			this.save(index);
			return {ok: true, path: target, existed: false};
		}
		if (stat.isDirectory()) return refuse('pasta', `Sem checkpoint de ${basename(target)}: é uma pasta, não um arquivo.`);
		if (stat.isSymbolicLink()) return refuse('link', `Sem checkpoint de ${basename(target)}: é um link simbólico, o /undo não restaura ele.`);
		if (stat.size > this.limits.maxFileBytes) {
			return refuse('grande', `Sem checkpoint de ${basename(target)}: ${Math.round(stat.size / 1024)} KB passa do limite de ${Math.round(this.limits.maxFileBytes / 1024)} KB do undo.`);
		}
		const id = this.nextId(index, 'e');
		const blob = `${id}.bin`;
		try {
			mkdirSync(this.blobsDir, {recursive: true, mode: 0o700});
			copyFileSync(target, join(this.blobsDir, blob));
			if (process.platform !== 'win32') chmodSync(join(this.blobsDir, blob), 0o600);
		} catch (error) {
			return refuse('erro', `Não consegui guardar o checkpoint de ${basename(target)}: ${error instanceof Error ? error.message : String(error)}`);
		}
		turn.entries.push({
			id, path: target, existed: true, blob, size: stat.size,
			mode: stat.mode & 0o777, createdAt: new Date().toISOString(),
		});
		this.pruneIndex(index, turn.id);
		this.save(index);
		return {ok: true, path: target, existed: true};
	}

	listTurns(): CheckpointTurn[] {
		return this.load().turns;
	}

	peekUndo(): {turnId: string; prompt?: string; historyLength?: number; files: number} | undefined {
		const turn = this.load().turns.at(-1);
		if (!turn) return undefined;
		return {
			turnId: turn.id,
			...(turn.prompt !== undefined ? {prompt: turn.prompt} : {}),
			...(turn.historyLength !== undefined ? {historyLength: turn.historyLength} : {}),
			files: turn.entries.length,
		};
	}

	stats(): {turns: number; snapshots: number; bytes: number} {
		const turns = this.load().turns;
		return {
			turns: turns.length,
			snapshots: turns.reduce((sum, turn) => sum + turn.entries.length, 0),
			bytes: turns.reduce((sum, turn) => sum + turn.entries.reduce((inner, entry) => inner + entry.size, 0), 0),
		};
	}

	/** Enforces the limits and deletes orphan blobs; safe to call on startup. */
	prune(): {turns: number; snapshots: number; bytes: number} {
		const index = this.load();
		this.pruneIndex(index, index.turns.at(-1)?.id);
		const referenced = new Set(index.turns.flatMap(turn => turn.entries.map(entry => entry.blob).filter(Boolean)));
		if (existsSync(this.blobsDir)) {
			for (const name of readdirSync(this.blobsDir)) {
				if (name.endsWith('.bin') && !referenced.has(name)) rmSync(join(this.blobsDir, name), {force: true});
			}
		}
		this.save(index);
		return this.stats();
	}

	/** For deleteSession: checkpoints of a deleted conversation go with it. */
	clear(): void {
		rmSync(this.dir, {recursive: true, force: true});
	}

	private restore(entry: CheckpointEntry): void {
		// The index is data on disk: never let it point the restore somewhere else.
		if (!isAbsolute(entry.path)) throw new Error('caminho registrado não é absoluto');
		if (ehSegredo(entry.path)) throw new Error('arquivo sensível não é restaurado por checkpoint');
		let stat;
		try {
			stat = lstatSync(entry.path);
		} catch {
			stat = undefined;
		}
		if (stat?.isDirectory()) throw new Error('agora é uma pasta; não apaguei nada');
		if (!entry.existed) {
			// rm on a symlink removes the link itself, never the target.
			if (stat) rmSync(entry.path, {force: true});
			return;
		}
		if (!entry.blob || !/^[0-9a-z-]+\.bin$/.test(entry.blob)) throw new Error('snapshot registrado é inválido');
		const blobPath = resolve(this.blobsDir, entry.blob);
		if (!blobPath.startsWith(`${resolve(this.blobsDir)}${sep}`)) throw new Error('snapshot fora da pasta de checkpoints');
		if (!existsSync(blobPath)) throw new Error('snapshot sumiu do disco');
		// A symlink planted after the snapshot must not redirect the restore.
		if (stat?.isSymbolicLink()) rmSync(entry.path, {force: true});
		mkdirSync(dirname(entry.path), {recursive: true});
		copyFileSync(blobPath, entry.path);
		if (entry.mode !== undefined && process.platform !== 'win32') {
			try {
				chmodSync(entry.path, entry.mode);
			} catch { /* mode is best effort */ }
		}
	}

	/**
	 * Restores the newest turn and drops it. Entries that fail stay recorded
	 * so a second /undo can retry just those. Undefined when nothing to undo.
	 */
	undoLast(): UndoResult | undefined {
		const index = this.load();
		const turn = index.turns.at(-1);
		if (!turn) return undefined;
		const errors: {path: string; message: string}[] = [];
		const failed: CheckpointEntry[] = [];
		let restored = 0;
		for (const entry of [...turn.entries].reverse()) {
			try {
				this.restore(entry);
				this.removeBlob(entry);
				restored += 1;
			} catch (error) {
				errors.push({path: entry.path, message: error instanceof Error ? error.message : String(error)});
				failed.push(entry);
			}
		}
		if (failed.length > 0) turn.entries = failed.reverse();
		else index.turns = index.turns.filter(item => item.id !== turn.id);
		this.save(index);
		return {
			turnId: turn.id,
			restored,
			...(turn.prompt !== undefined ? {prompt: turn.prompt} : {}),
			...(turn.historyLength !== undefined ? {historyLength: turn.historyLength} : {}),
			errors,
		};
	}
}

export function openCheckpoints(sessionId: string, options: CheckpointOptions = {}): CheckpointStore {
	return new CheckpointStore(sessionId, options);
}
