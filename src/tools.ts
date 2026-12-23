import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync} from 'node:fs';
import {basename} from 'node:path';
import {dirname, isAbsolute, join, relative, resolve, sep, win32} from 'node:path';
import type {ToolSchema} from './types.js';
import {pastaExiste, resolverPastaTrabalho} from './workdir.js';

const MAX_OUTPUT = 40_000;
const MAX_FILE = 200_000;
const BASH_TIMEOUT_MS = 120_000;
const SKIPPED = new Set(['node_modules', '.git', 'dist', '.rune']);

export type ToolRunOptions = {
	/** Set only after the user approved this exact path outside the working folder. */
	allowOutside?: boolean;
	/** Live stdout/stderr chunks while a shell command runs. */
	onOutput?: (chunk: string) => void;
};

export type Tool = ToolSchema & {
	/** Anything that changes the disk asks; sensitive reads ask too (see precisaAprovar). */
	mutating: boolean;
	precisaAprovar?: (args: Record<string, unknown>, root?: string) => boolean;
	summarize: (args: Record<string, unknown>, root?: string) => string;
	run: (args: Record<string, unknown>, root: string, signal: AbortSignal, options?: ToolRunOptions) => Promise<string>;
};

function text(args: Record<string, unknown>, key: string): string {
	const value = args[key];
	if (typeof value !== 'string') throw new Error(`Falta o argumento "${key}".`);
	return value;
}

function foraDe(base: string, target: string): boolean {
	const rel = relative(base, target);
	return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/**
 * The absolute path a tool call would touch if it lands outside the working
 * folder (lexically or through a symlink/junction), or null when it stays in.
 * Outside access is not refused outright any more: the agent asks first,
 * showing this exact path, and only then runs with allowOutside.
 */
export function caminhoFora(root: string, input: string): string | null {
	const target = resolve(root, input);
	let probe = target;
	while (!existsSync(probe) && probe !== dirname(probe)) probe = dirname(probe);
	let realTarget = target;
	try {
		realTarget = join(realpathSync(probe), relative(probe, target));
	} catch {
		// Keep the lexical target; the tool itself will report a missing path.
	}
	let realRoot = resolve(root);
	try {
		realRoot = realpathSync(root);
	} catch {
		// Same as above.
	}
	return foraDe(resolve(root), target) || foraDe(realRoot, realTarget) ? realTarget : null;
}

/** Resolves a tool path; outside the working folder only with prior approval. */
export function inside(root: string, input: string, allowOutside = false): string {
	const fora = caminhoFora(root, input);
	if (fora && !allowOutside) {
		throw new Error(`Caminho fora da pasta de trabalho: ${fora} (precisa da tua aprovação)`);
	}
	return resolve(root, input);
}

/** Approval summary prefix that makes an outside path impossible to miss. */
function rotulo(root: string | undefined, input: string): string {
	const fora = root ? caminhoFora(root, input) : null;
	return fora ? `FORA da pasta de trabalho: ${fora}` : input;
}

/** Files that likely hold secrets: reading them asks first, searching skips them. */
export function arquivoSensivel(path: string): boolean {
	const nome = basename(path).toLowerCase();
	return nome === '.env' || nome.startsWith('.env.') || /\.(pem|key|p12|pfx)$/.test(nome)
		|| nome.startsWith('id_rsa') || nome.startsWith('id_ed25519') || nome.startsWith('credentials')
		|| nome === '.npmrc' || nome === '.netrc';
}

function previaDiff(antes: string | undefined, depois: string): string {
	const linhasDepois = depois.split('\n');
	const cabeca = linhasDepois.slice(0, 12).map(l => `+ ${l.slice(0, 120)}`).join('\n');
	const resto = linhasDepois.length > 12 ? `\n+ … (${linhasDepois.length - 12} linhas a mais)` : '';
	const tamanho = antes === undefined ? 'arquivo novo' : `${antes.split('\n').length} → ${linhasDepois.length} linhas`;
	return `${tamanho}\n${cabeca}${resto}`;
}

export function clip(output: string): string {
	if (output.length <= MAX_OUTPUT) return output;
	return `${output.slice(0, MAX_OUTPUT)}\n\n[… cortado: ${output.length - MAX_OUTPUT} caracteres a mais]`;
}

function walk(folder: string, root: string, found: string[], limit: number): void {
	for (const entry of readdirSync(folder, {withFileTypes: true})) {
		if (found.length >= limit) return;
		if (SKIPPED.has(entry.name) || arquivoSensivel(entry.name)) continue;
		if (entry.isSymbolicLink()) continue;
		const full = join(folder, entry.name);
		if (entry.isDirectory()) walk(full, root, found, limit);
		else found.push(relative(root, full));
	}
}

// Windows PowerShell 5.1 writes in the console code page, which turns every accent into garbage.
const POWERSHELL_PREAMBLE = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; ";

export type ShellChoice = {file: string; args: string[]; kind: 'powershell' | 'pwsh' | 'cmd' | 'sh'};

/**
 * Windows shells in order. Absolute System32 paths first: a broken PATH on
 * the user's machine must not turn every command into spawn ENOENT.
 */
export function shellCandidates(
	platform: string = process.platform,
	env: NodeJS.ProcessEnv = process.env,
	exists: (path: string) => boolean = existsSync,
): ShellChoice[] {
	if (platform !== 'win32') return [{file: 'sh', args: ['-c'], kind: 'sh'}];
	const systemRoot = env['SystemRoot'] ?? env['WINDIR'] ?? 'C:\\Windows';
	const programFiles = env['ProgramFiles'] ?? 'C:\\Program Files';
	const wanted: ShellChoice[] = [
		{file: win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoProfile', '-NonInteractive', '-Command'], kind: 'powershell'},
		{file: win32.join(programFiles, 'PowerShell', '7', 'pwsh.exe'), args: ['-NoProfile', '-NonInteractive', '-Command'], kind: 'pwsh'},
		{file: win32.join(systemRoot, 'System32', 'cmd.exe'), args: ['/d', '/s', '/c'], kind: 'cmd'},
		{file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command'], kind: 'powershell'},
		{file: 'pwsh', args: ['-NoProfile', '-NonInteractive', '-Command'], kind: 'pwsh'},
		{file: 'cmd.exe', args: ['/d', '/s', '/c'], kind: 'cmd'},
	];
	// Absolute paths we can verify first; bare names last (PATH lookup).
	return [...wanted.filter(c => win32.isAbsolute(c.file) && exists(c.file)), ...wanted.filter(c => !win32.isAbsolute(c.file))];
}

export function shellCommand(choice: ShellChoice, command: string): string[] {
	if (choice.kind === 'cmd') return [...choice.args, `chcp 65001>nul & ${command}`];
	if (choice.kind === 'sh') return [...choice.args, command];
	return [...choice.args, POWERSHELL_PREAMBLE + command];
}

export function runShell(command: string, root: string, signal: AbortSignal, timeoutMs = BASH_TIMEOUT_MS, onOutput?: (chunk: string) => void): Promise<string> {
	const isWindows = process.platform === 'win32';
	const candidates = shellCandidates();
	const tried: string[] = [];
	// A deleted session folder must not kill the terminal: recover to an
	// existing folder up front and say so in the output, never raw ENOENT.
	let avisoPasta = '';
	if (!pastaExiste(root)) {
		const resolvida = resolverPastaTrabalho(root);
		avisoPasta = `[aviso] ${resolvida.aviso}\n`;
		root = resolvida.root;
	}
	const comAviso = (texto: string): string => avisoPasta + texto;
	const attempt = (index: number): Promise<string> => new Promise(resolvePromise => {
		const choice = candidates[index];
		if (!choice) {
			resolvePromise(
				`Não foi possível executar: nenhum shell encontrado nesta máquina (tentei ${tried.join(', ') || 'nenhum'}). ` +
				'No Windows, confira se o PowerShell existe em C:\\Windows\\System32\\WindowsPowerShell ou instale o PowerShell 7 (pwsh).',
			);
			return;
		}
		tried.push(choice.file);
		const child = spawn(choice.file, shellCommand(choice, command), {
			// No stdin: a command waiting for input would otherwise hang until the timeout.
			cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: !isWindows,
		});
		let output = '';
		let settled = false;
		const append = (chunk: Buffer) => {
			const text = chunk.toString('utf8');
			if (output.length < MAX_OUTPUT * 2) output += text;
			onOutput?.(text);
		};
		child.stdout.on('data', append);
		child.stderr.on('data', append);
		let timedOut = false;
		const stop = () => {
			// Killing only the shell leaves grandchildren (e.g. `sleep`) holding the
			// pipes, so 'close' would wait for them and the timeout would not hold.
			try {
				if (!isWindows && child.pid) process.kill(-child.pid, 'SIGKILL');
				else if (isWindows && child.pid) spawn(join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/T', '/F'], {windowsHide: true});
				else child.kill();
			} catch {
				child.kill();
			}
			child.stdout?.destroy();
			child.stderr?.destroy();
		};
		signal.addEventListener('abort', stop, {once: true});
		const timer = setTimeout(() => {
			timedOut = true;
			stop();
		}, timeoutMs);
		child.on('close', code => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal.removeEventListener('abort', stop);
			const body = output.trim() || '(sem saída)';
			if (timedOut) {
				resolvePromise(
					`${body}\n[encerrado: passou de ${Math.round(timeoutMs / 1000)} s. Use um comando mais rápido, por exemplo sem -Recurse em pastas grandes, ou confira se o caminho existe.]`,
				);
			} else if (signal.aborted) resolvePromise(`${body}\n[interrompido pelo usuário]`);
			else resolvePromise(`${body}\n[código de saída ${code ?? '?'}]`);
		});
		child.on('error', error => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			signal.removeEventListener('abort', stop);
			// Folder deleted between the check and the spawn: recover and retry
			// once in the new folder instead of surfacing a raw spawn ENOENT.
			if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !pastaExiste(root)) {
				const resolvida = resolverPastaTrabalho(root);
				avisoPasta = `[aviso] ${resolvida.aviso}\n`;
				root = resolvida.root;
				void attempt(index).then(resolvePromise);
				return;
			}
			// Shell missing (ENOENT): fall through to the next candidate.
			if ((error as NodeJS.ErrnoException).code === 'ENOENT' && index + 1 < candidates.length) {
				void attempt(index + 1).then(resolvePromise);
				return;
			}
			resolvePromise(`Não foi possível executar com ${choice.file} na pasta ${root}: ${error.message}`);
		});
	});
	return attempt(0).then(comAviso);
}

export const TOOLS: Tool[] = [
	{
		name: 'read_file',
		description: 'Lê um arquivo de texto da pasta de trabalho. Aceita offset e limit (em linhas) para arquivos grandes.',
		parameters: {
			type: 'object',
			properties: {
				path: {type: 'string'},
				offset: {type: 'number', description: 'Primeira linha (começa em 1).'},
				limit: {type: 'number', description: 'Quantas linhas ler.'},
			},
			required: ['path'],
		},
		mutating: false,
		precisaAprovar: (args, root) => arquivoSensivel(String(args['path'] ?? '')) || Boolean(root && caminhoFora(root, String(args['path'] ?? ''))),
		summarize: (args, root) => `ler ${rotulo(root, String(args['path'] ?? ''))}${arquivoSensivel(String(args['path'] ?? '')) ? ' (arquivo sensível)' : ''}`,
		async run(args, root, _signal, options) {
			const path = inside(root, text(args, 'path'), options?.allowOutside);
			if (statSync(path).size > MAX_FILE * 5) throw new Error('Arquivo grande demais. Use offset e limit.');
			const lines = readFileSync(path, 'utf8').split('\n');
			const start = Math.max(Number(args['offset'] ?? 1), 1) - 1;
			const end = args['limit'] ? start + Number(args['limit']) : lines.length;
			return clip(
				lines
					.slice(start, end)
					.map((line, index) => `${String(start + index + 1).padStart(5)}  ${line}`)
					.join('\n'),
			);
		},
	},
	{
		name: 'list_directory',
		description: 'Lista os arquivos e pastas de uma pasta (padrão: a raiz do projeto). Caminhos fora da pasta de trabalho pedem aprovação mostrando o caminho absoluto.',
		parameters: {type: 'object', properties: {path: {type: 'string'}}},
		mutating: false,
		precisaAprovar: (args, root) => Boolean(root && caminhoFora(root, typeof args['path'] === 'string' ? args['path'] : '.')),
		summarize: (args, root) => `listar ${rotulo(root, String(args['path'] ?? '.'))}`,
		async run(args, root, _signal, options) {
			const folder = inside(root, typeof args['path'] === 'string' ? args['path'] : '.', options?.allowOutside);
			const rows = readdirSync(folder, {withFileTypes: true})
				.filter(entry => !SKIPPED.has(entry.name))
				.map(entry => `${entry.isDirectory() ? 'pasta  ' : 'arquivo'} ${entry.name}`);
			return rows.length > 0 ? rows.join('\n') : '(vazia)';
		},
	},
	{
		name: 'search_files',
		description: 'Procura um texto (ou regex, com regex=true) dentro dos arquivos do projeto e devolve arquivo:linha: trecho.',
		parameters: {
			type: 'object',
			properties: {query: {type: 'string'}, path: {type: 'string'}, regex: {type: 'boolean', description: 'Tratar query como expressão regular.'}},
			required: ['query'],
		},
		mutating: false,
		precisaAprovar: (args, root) => Boolean(root && caminhoFora(root, typeof args['path'] === 'string' ? args['path'] : '.')),
		summarize: (args, root) => `buscar "${String(args['query'] ?? '')}"${root && caminhoFora(root, typeof args['path'] === 'string' ? args['path'] : '.') ? ` em ${rotulo(root, String(args['path'] ?? '.'))}` : ''}`,
		async run(args, root, _signal, options) {
			const rawQuery = text(args, 'query');
			const query = rawQuery.toLowerCase();
			let pattern: RegExp | undefined;
			if (args['regex'] === true) {
				try { pattern = new RegExp(rawQuery, 'i'); } catch { throw new Error(`Regex inválida: ${rawQuery}`); }
			}
			const base = inside(root, typeof args['path'] === 'string' ? args['path'] : '.', options?.allowOutside);
			const files: string[] = [];
			walk(base, base, files, 2000);
			const hits: string[] = [];
			for (const [position, file] of files.entries()) {
				if (hits.length >= 200) break;
				// Sync reads would freeze the screen for the whole search; let it redraw between batches.
				if (position % 40 === 39) await new Promise(resolve => setImmediate(resolve));
				let content: string;
				const full = join(base, file);
				try {
					if (statSync(full).size > MAX_FILE) continue;
					content = readFileSync(full, 'utf8');
				} catch {
					continue;
				}
				if (content.includes('\u0000')) continue;
				content.split('\n').forEach((line, index) => {
					if (hits.length < 200 && (pattern ? pattern.test(line) : line.toLowerCase().includes(query))) hits.push(`${base === resolve(root) ? file : full}:${index + 1}: ${line.trim().slice(0, 160)}`);
				});
			}
			return hits.length > 0 ? clip(hits.join('\n')) : 'Nenhum resultado.';
		},
	},
	{
		name: 'find_files',
		description: 'Acha arquivos pelo nome ou padrão glob simples (ex.: *.test.ts, src/**/*.tsx).',
		parameters: {type: 'object', properties: {pattern: {type: 'string'}}, required: ['pattern']},
		mutating: false,
		summarize: args => `achar arquivos "${String(args['pattern'] ?? '')}"`,
		async run(args, root) {
			const pattern = text(args, 'pattern').replace(/\\/g, '/');
			const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
				.replace(/\*\*\//g, '\u0001').replace(/\*/g, '[^/]*').replace(/\?/g, '.')
				.replace(/\u0001/g, '(?:.*/)?');
			const regex = new RegExp(`(^|/)${escaped}$`, 'i');
			const files: string[] = [];
			walk(root, root, files, 5000);
			const hits = files.filter(file => regex.test(file.replace(/\\/g, '/'))).slice(0, 200);
			return hits.length > 0 ? hits.join('\n') : 'Nenhum arquivo com esse padrão.';
		},
	},
	{
		name: 'write_file',
		description: 'Cria ou substitui um arquivo inteiro. Fora da pasta de trabalho, pede aprovação mostrando o caminho absoluto.',
		parameters: {
			type: 'object',
			properties: {path: {type: 'string'}, content: {type: 'string'}},
			required: ['path', 'content'],
		},
		mutating: true,
		summarize: (args, root) => {
			let antes: string | undefined;
			try {
				const alvo = root ? inside(root, String(args['path'] ?? ''), true) : String(args['path'] ?? '');
				if (existsSync(alvo)) antes = readFileSync(alvo, 'utf8');
			} catch { /* preview only */ }
			const depois = String(args['content'] ?? '');
			if (antes === undefined) return `gravar ${rotulo(root, String(args['path'] ?? ''))}\n${previaDiff(undefined, depois)}`;
			const removidas = antes.split('\n').filter(linha => linha && !depois.includes(linha)).slice(0, 8);
			const cabeca = removidas.length ? removidas.map(l => `- ${l.slice(0, 120)}`).join('\n') + '\n' : '';
			return `gravar ${rotulo(root, String(args['path'] ?? ''))} (sobrescreve)\n${cabeca}${previaDiff(antes, depois)}`;
		},
		async run(args, root, _signal, options) {
			const path = inside(root, text(args, 'path'), options?.allowOutside);
			mkdirSync(dirname(path), {recursive: true});
			writeFileSync(path, text(args, 'content'), 'utf8');
			return `Gravado: ${caminhoFora(root, path) ?? relative(root, path)}`;
		},
	},
	{
		name: 'edit_file',
		description: 'Troca um trecho exato de um arquivo. O trecho antigo precisa aparecer uma única vez.',
		parameters: {
			type: 'object',
			properties: {path: {type: 'string'}, old: {type: 'string'}, new: {type: 'string'}},
			required: ['path', 'old', 'new'],
		},
		mutating: true,
		summarize: (args, root) => `editar ${rotulo(root, String(args['path'] ?? ''))}\n- ${String(args['old'] ?? '').split('\n').slice(0, 6).join('\n- ')}\n+ ${String(args['new'] ?? '').split('\n').slice(0, 6).join('\n+ ')}`,
		async run(args, root, _signal, options) {
			const path = inside(root, text(args, 'path'), options?.allowOutside);
			const before = readFileSync(path, 'utf8');
			const old = text(args, 'old');
			const count = old ? before.split(old).length - 1 : 0;
			if (count === 0) throw new Error('O trecho antigo não foi encontrado. Releia o arquivo.');
			if (count > 1) throw new Error(`O trecho antigo aparece ${count} vezes. Inclua mais contexto.`);
			writeFileSync(path, before.replace(old, () => text(args, 'new')), 'utf8');
			return `Editado: ${caminhoFora(root, path) ?? relative(root, path)}`;
		},
	},
	{
		name: 'bash',
		description:
			'Executa um comando no terminal do usuário (começa na pasta do projeto, mas pode acessar o PC inteiro — cada comando pede aprovação mostrando o comando inteiro). No Windows é o Windows PowerShell 5.1 (sem &&; use ;). A saída aparece ao vivo e o usuário pode interromper. Comandos com mais de 120 s são encerrados.',
		parameters: {type: 'object', properties: {command: {type: 'string'}}, required: ['command']},
		mutating: true,
		summarize: args => `$ ${String(args['command'] ?? '')}`,
		async run(args, root, signal, options) {
			return clip(await runShell(text(args, 'command'), root, signal, BASH_TIMEOUT_MS, options?.onOutput));
		},
	},
];

export function toolsFor(mode: 'build' | 'plan'): Tool[] {
	return mode === 'plan' ? TOOLS.filter(tool => !tool.mutating) : TOOLS;
}

export function findTool(name: string): Tool | undefined {
	return TOOLS.find(tool => tool.name === name);
}

export function precisaAprovar(tool: Tool, args: Record<string, unknown>, root?: string): boolean {
	// Anything outside the working folder always asks, read or write.
	if (root && typeof args['path'] === 'string' && caminhoFora(root, args['path'])) return true;
	return tool.precisaAprovar ? tool.precisaAprovar(args, root) : tool.mutating;
}
