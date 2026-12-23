import {randomBytes} from 'node:crypto';
import {mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {runeHome} from './store.js';
import {looksCorrupted, type Message} from './types.js';
import {deserializeMessages, serializeMessages} from './reasoning.js';
import {attachmentPlaceholder} from './vision.js';
import {openCheckpoints} from './checkpoint.js';
import {pastaExiste} from './workdir.js';

export type Session = {
	id: string;
	title: string;
	/** Set by /rename; wins over the automatic title. */
	customTitle?: string;
	cwd: string;
	updatedAt: string;
	messages: Message[];
};

function folder(): string {
	const path = join(runeHome(), 'sessions');
	mkdirSync(path, {recursive: true});
	return path;
}

/** Ids come from a clock, never from user input, so they cannot escape the folder. */
function fileFor(id: string): string {
	if (!/^[0-9a-z-]+$/.test(id)) throw new Error(`Id de sessão inválido: ${id}`);
	return join(folder(), `${id}.json`);
}

export function newSession(cwd: string): Session {
	const now = new Date();
	// Timestamp alone collides when two chats start in the same millisecond —
	// they would literally be the same session file. Random suffix separates them.
	const id = `${now.toISOString().replace(/[:.]/g, '-').toLowerCase()}-${randomBytes(4).toString('hex')}`;
	return {id, title: 'Nova conversa', cwd, updatedAt: now.toISOString(), messages: []};
}

export function titleFrom(messages: Message[]): string {
	const first = messages.find(message => message.role === 'user')?.content.replace(/\s+/g, ' ').trim();
	if (!first) return 'Nova conversa';
	return first.length > 60 ? `${first.slice(0, 57)}…` : first;
}

export function saveSession(session: Session): void {
	// Image base64 never lands on disk: only the metadata stays, so the
	// session file stays small and old images are not resent.
	const messages = serializeMessages(session.messages).map(message =>
		message.images?.length ? {...message, images: message.images.map(img => ({...img, base64: ''}))} : message,
	);
	const next: Session = {...session, messages, title: session.customTitle?.trim() || titleFrom(session.messages), updatedAt: new Date().toISOString()};
	const path = fileFor(session.id);
	const temp = `${path}.tmp`;
	writeFileSync(temp, JSON.stringify(next, null, 2), 'utf8');
	renameSync(temp, path);
}

/** Corrupted assistant text (older versions saved it) would poison every later request. */
export function withoutCorrupted(messages: Message[]): Message[] {
	return messages.flatMap(message => {
		if (message.role !== 'assistant' || !looksCorrupted(message.content)) return [message];
		// Tool calls must keep their message, or their results lose the call they answer.
		return message.toolCalls?.length ? [{...message, content: ''}] : [];
	});
}

export function loadSession(id: string): Session | undefined {
	try {
		const session = JSON.parse(readFileSync(fileFor(id), 'utf8')) as Session;
		return {...session, messages: deserializeMessages(withoutCorrupted(session.messages))};
	} catch {
		return undefined;
	}
}

export function listSessions(): Session[] {
	const found: Session[] = [];
	for (const name of readdirSync(folder())) {
		if (!name.endsWith('.json')) continue;
		const session = loadSession(name.slice(0, -5));
		if (session && session.messages.length > 0) found.push(session);
	}
	return found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function renameSession(id: string, title: string): Session | undefined {
	const session = loadSession(id);
	if (!session) return undefined;
	const clean = title.replace(/\s+/g, ' ').trim().slice(0, 80);
	const next: Session = {...session, ...(clean ? {customTitle: clean} : {customTitle: undefined})};
	saveSession(next);
	return loadSession(id);
}

/**
 * Point a session at another existing folder without touching its history —
 * the way out when the original folder was deleted/moved.
 */
export function setSessionCwd(id: string, cwd: string): Session | undefined {
	const session = loadSession(id);
	if (!session) return undefined;
	if (!pastaExiste(cwd)) throw new Error(`Essa pasta não existe: ${cwd}. Confere o caminho e tenta de novo com /pasta <caminho>.`);
	saveSession({...session, cwd});
	return loadSession(id);
}

/** Title and message content both count, so an old answer can be found again. */
export function sessionMatches(session: Session, query: string): boolean {
	const needle = query.trim().toLowerCase();
	if (!needle) return true;
	return session.title.toLowerCase().includes(needle)
		|| session.messages.some(message => message.content.toLowerCase().includes(needle));
}

export function deleteSession(id: string): void {
	rmSync(fileFor(id), {force: true});
	try { openCheckpoints(id).clear(); } catch { /* checkpoint cleanup is best effort */ }
}

export function exportMarkdown(session: Session): string {
	const body = session.messages
		.filter(message => message.role === 'user' || (message.role === 'assistant' && message.content))
		.map(message => `### ${message.role === 'user' ? 'Você' : 'RUNE'}\n\n${message.content}${message.images?.length ? `\n\n${attachmentPlaceholder(message.images)}` : ''}`)
		.join('\n\n');
	return `# ${session.title}\n\n${body}\n`;
}
