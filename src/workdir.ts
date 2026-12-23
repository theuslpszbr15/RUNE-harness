import {statSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, resolve} from 'node:path';

/** True only for a folder that exists right now (a file at that path is not a workdir). */
/** True when dir is the user's home folder itself (not a subfolder). */
export function ehPastaHome(dir: string | undefined | null): boolean {
	if (!dir) return false;
	const norm = (value: string) => {
		const resolved = resolve(value).replace(/[\\/]+$/, '');
		return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
	};
	return norm(dir) === norm(homedir());
}

export function pastaExiste(dir: string | undefined | null): boolean {
	if (!dir) return false;
	try {
		return statSync(dir).isDirectory();
	} catch {
		return false;
	}
}

/**
 * process.cwd() itself throws when the folder the process started in was
 * deleted — exactly the reported bug — so it can never be read bare.
 */
export function pastaAtualSegura(): string | undefined {
	try {
		const atual = process.cwd();
		return pastaExiste(atual) ? atual : undefined;
	} catch {
		return undefined;
	}
}

function ancestralExistente(dir: string): string | undefined {
	let probe = resolve(dir);
	while (probe !== dirname(probe)) {
		probe = dirname(probe);
		if (pastaExiste(probe)) return probe;
	}
	return pastaExiste(probe) ? probe : undefined;
}

export type PastaResolvida = {
	root: string;
	/** The folder that no longer exists, when a recovery happened. */
	morta?: string;
	/** Ready-to-show pt-BR sentence, when a recovery happened. */
	aviso?: string;
};

/**
 * A session folder can be deleted/moved between turns (old version folder
 * cleaned up, project renamed). Never let that kill the terminal until a new
 * chat: fall back to the folder RUNE was opened in, then the process folder,
 * then the nearest surviving parent, then home — and say so out loud.
 */
export function resolverPastaTrabalho(preferida: string | undefined | null, fallback?: string): PastaResolvida {
	if (preferida && pastaExiste(preferida)) return {root: resolve(preferida)};
	const morta = preferida ? resolve(preferida) : undefined;
	const candidatos = [fallback, pastaAtualSegura(), morta ? ancestralExistente(morta) : undefined, homedir()];
	const root = candidatos.find((candidato): candidato is string => Boolean(candidato && pastaExiste(candidato))) ?? resolve('.');
	if (!morta) return {root: resolve(root)};
	return {
		root: resolve(root),
		morta,
		aviso:
			`A pasta desta conversa não existe mais: ${morta}. ` +
			`Troquei a pasta de trabalho pra ${resolve(root)} pra tu não ficar sem terminal — o histórico foi mantido. ` +
			'Pra usar outra pasta, usa /pasta <caminho>.',
	};
}
