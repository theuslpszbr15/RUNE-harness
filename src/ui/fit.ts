import {homedir} from 'node:os';
import {sep} from 'node:path';

export type LogoSize = 'full' | 'name' | 'mini';

/** The home screen must fit the window together with the prompt, hints and footer. */
export function logoSizeFor(rows: number): LogoSize {
	if (rows >= 36) return 'full';
	if (rows >= 22) return 'name';
	return 'mini';
}

/** Sidebar only when the transcript keeps a comfortable width beside it. */
export const SIDEBAR_MIN_COLUMNS = 110;

export function sidebarWidth(columns: number): number {
	return columns >= 170 ? 40 : 34;
}

/** Composer/dialog column on the home screen: grows with the window, stops before lines get silly. */
export function homeColumnWidth(columns: number, sidebar: boolean): number {
	const main = columns - (sidebar ? sidebarWidth(columns) : 0);
	return Math.max(24, Math.min(main - 4, 110));
}

export function formatElapsed(seconds: number): string {
	return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}min ${seconds % 60}s`;
}

export function formatTokens(count: number): string {
	if (count < 1000) return String(count);
	if (count < 1_000_000) return `${(count / 1000).toFixed(count < 10_000 ? 1 : 0)}k`;
	return `${(count / 1_000_000).toFixed(1)}M`;
}

export function shortPath(path: string, home = homedir()): string {
	return path.toLowerCase().startsWith(home.toLowerCase()) ? `~${path.slice(home.length)}` || '~' : path;
}

export function relativeTime(iso: string, now = Date.now()): string {
	const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
	if (seconds < 60) return 'agora';
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes} min`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours} h`;
	const days = Math.round(hours / 24);
	return days === 1 ? 'ontem' : `${days} dias`;
}

// ASCII only: braille and dingbats are missing from Consolas (the cmd default
// font), where they render as empty boxes. | / - \ spins fine everywhere.
const SPINNER = ['|', '/', '-', '\\'];

export function spinnerFrame(tick: number): string {
	return SPINNER[tick % SPINNER.length] ?? '|';
}

/** The web UI URL carries its access token in the query; the screen only ever sees host and path. */
export function maskedUrl(url: string): string {
	try {
		const parsed = new URL(url);
		return `${parsed.origin}${parsed.pathname}`;
	} catch {
		return url.split(/[?#]/)[0] ?? url;
	}
}

export function relativeTo(root: string, path: string): string {
	const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
	return path.startsWith(prefix) ? path.slice(prefix.length).split(sep).join('/') : path;
}
