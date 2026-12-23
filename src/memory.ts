import {appendFileSync, existsSync, mkdirSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {runeHome} from './store.js';

/** Long-term notes the user asked the RUNE to remember, across conversations. */
export function memoryPath(): string {
	return join(runeHome(), 'memory.md');
}

export function readMemory(): string {
	try {
		return existsSync(memoryPath()) ? readFileSync(memoryPath(), 'utf8').trim().slice(0, 8000) : '';
	} catch {
		return '';
	}
}

export function remember(text: string): string {
	const clean = text.replace(/\s+/g, ' ').trim().slice(0, 500);
	if (!clean) throw new Error('Escreve o que é pra lembrar: /remember <texto>');
	mkdirSync(dirname(memoryPath()), {recursive: true});
	appendFileSync(memoryPath(), `- ${clean}\n`, 'utf8');
	return clean;
}
