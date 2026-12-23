import {spawn} from 'node:child_process';
import {cpSync, existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {FetchLike} from './types.js';

/** Public repo the RUNE updates itself from; no token needed to read releases. */
export const UPDATE_REPO = 'theuslpszbr15/RUNE-harness';

export type UpdateInfo = {
	/** Plain version, no leading v: "0.2.0". */
	version: string;
	tag: string;
	url: string;
	tarballUrl: string;
	notes?: string;
};

/** "v1.2.3" / "1.2" -> [1,2,3]; anything else -> null. */
export function parseVersion(text: string): [number, number, number] | null {
	const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(text.trim());
	if (!match) return null;
	return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

/** Negative when a < b, zero when equal, positive when a > b. Unparsable counts as oldest. */
export function compareVersions(a: string, b: string): number {
	const left = parseVersion(a) ?? [0, 0, 0];
	const right = parseVersion(b) ?? [0, 0, 0];
	for (let i = 0; i < 3; i += 1) {
		if (left[i] !== right[i]) return (left[i] ?? 0) - (right[i] ?? 0);
	}
	return 0;
}

const plain = (tag: string) => tag.replace(/^v/, '');

/**
 * Asks GitHub for the newest release (falling back to the newest tag).
 * Returns the update only when it is newer than `current`; offline, rate-limited
 * or no release yet all resolve to null, so startup never breaks or nags.
 */
export async function checkForUpdate(current: string, fetchImpl: FetchLike = fetch, timeoutMs = 4_000): Promise<UpdateInfo | null> {
	// Simulated update for prints/tests: RUNE_FAKE_UPDATE=v0.2.0 shows the banner.
	const fake = process.env['RUNE_FAKE_UPDATE'];
	if (fake && compareVersions(fake, current) > 0) {
		return {version: plain(fake), tag: fake.startsWith('v') ? fake : `v${fake}`, url: `https://github.com/${UPDATE_REPO}/releases`, tarballUrl: `https://api.github.com/repos/${UPDATE_REPO}/tarball/${fake}`};
	}
	if (process.env['RUNE_NO_UPDATE_CHECK']) return null;
	const headers = {Accept: 'application/vnd.github+json', 'User-Agent': 'RUNE'};
	try {
		const release = await fetchImpl(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {headers, signal: AbortSignal.timeout(timeoutMs)});
		if (release.ok) {
			const data = (await release.json()) as {tag_name?: string; html_url?: string; tarball_url?: string; body?: string};
			if (data.tag_name && compareVersions(data.tag_name, current) > 0) {
				return {
					version: plain(data.tag_name),
					tag: data.tag_name,
					url: data.html_url ?? `https://github.com/${UPDATE_REPO}/releases`,
					tarballUrl: data.tarball_url ?? `https://api.github.com/repos/${UPDATE_REPO}/tarball/${data.tag_name}`,
					...(data.body ? {notes: data.body.slice(0, 500)} : {}),
				};
			}
			return null;
		}
		if (release.status !== 404) return null;
		// No release published yet: the newest tag still counts as a version.
		const tags = await fetchImpl(`https://api.github.com/repos/${UPDATE_REPO}/tags?per_page=1`, {headers, signal: AbortSignal.timeout(timeoutMs)});
		if (!tags.ok) return null;
		const list = (await tags.json()) as Array<{name?: string; tarball_url?: string}>;
		const tag = list[0];
		if (!tag?.name || compareVersions(tag.name, current) <= 0) return null;
		return {
			version: plain(tag.name),
			tag: tag.name,
			url: `https://github.com/${UPDATE_REPO}/releases/tag/${tag.name}`,
			tarballUrl: tag.tarball_url ?? `https://api.github.com/repos/${UPDATE_REPO}/tarball/${tag.name}`,
		};
	} catch {
		return null;
	}
}

/** Folder the running RUNE lives in (dist/.. or src/..), the one an update replaces. */
export function installDir(): string {
	return dirname(dirname(fileURLToPath(import.meta.url)));
}

export type UpdatePlan = {kind: 'git' | 'tarball'; steps: string[]};

export function planUpdate(dir: string): UpdatePlan {
	if (existsSync(join(dir, '.git'))) {
		return {kind: 'git', steps: ['git pull --ff-only', 'npm install', 'npm run build']};
	}
	return {kind: 'tarball', steps: ['baixar a nova versão do GitHub', 'substituir os arquivos do programa (tuas chaves e conversas em ~/.rune não são tocadas)', 'npm install', 'npm run build']};
}

export type RunCommand = (command: string, args: string[], cwd: string) => Promise<void>;

const runReal: RunCommand = (command, args, cwd) =>
	new Promise((resolve, reject) => {
		const child = spawn(command, args, {cwd, shell: process.platform === 'win32', stdio: 'ignore'});
		child.on('error', reject);
		child.on('close', code => (code === 0 ? resolve() : reject(new Error(`${command} ${args.join(' ')} saiu com código ${code}`))));
	});

const npm = () => (process.platform === 'win32' ? 'npm.cmd' : 'npm');

/** Folders an update never overwrites inside the install dir. */
const PRESERVED = new Set(['.git', 'node_modules', 'dist', '.rune']);

/**
 * Applies an update the user already approved on screen. Progress lines go to
 * `onProgress`; ~/.rune (keys, sessions, config) lives outside the install dir
 * and is never touched.
 */
export async function performUpdate(
	update: UpdateInfo,
	options: {dir?: string; fetchImpl?: FetchLike; run?: RunCommand; onProgress?: (line: string) => void} = {},
): Promise<void> {
	const dir = options.dir ?? installDir();
	const run = options.run ?? runReal;
	const progress = options.onProgress ?? (() => {});
	const plan = planUpdate(dir);

	if (plan.kind === 'git') {
		progress('Baixando a nova versão (git pull)…');
		await run('git', ['pull', '--ff-only'], dir);
	} else {
		progress(`Baixando o RUNE v${update.version} do GitHub…`);
		const response = await (options.fetchImpl ?? fetch)(update.tarballUrl, {headers: {'User-Agent': 'RUNE'}, signal: AbortSignal.timeout(120_000)});
		if (!response.ok) throw new Error(`O GitHub respondeu ${response.status} ao baixar a atualização.`);
		const staging = mkdtempSync(join(tmpdir(), 'rune-update-'));
		try {
			const archive = join(staging, 'rune.tar.gz');
			writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
			const extracted = join(staging, 'extracted');
			await run('tar', ['-xzf', 'rune.tar.gz', '-C', staging], staging);
			// GitHub tarballs hold one top folder (owner-repo-<sha>); find it via the extracted marker.
			const {readdirSync, mkdirSync} = await import('node:fs');
			mkdirSync(extracted, {recursive: true});
			const top = readdirSync(staging).find(name => name !== 'rune.tar.gz' && name !== 'extracted');
			if (!top) throw new Error('O arquivo da atualização veio vazio.');
			progress('Substituindo os arquivos do programa…');
			cpSync(join(staging, top), dir, {
				recursive: true,
				filter: source => !PRESERVED.has(source.split(/[\\/]/).at(-1) ?? ''),
			});
		} finally {
			rmSync(staging, {recursive: true, force: true});
		}
	}

	progress('Instalando dependências (npm install)…');
	await run(npm(), ['install'], dir);
	progress('Compilando (npm run build)…');
	await run(npm(), ['run', 'build'], dir);
	progress(`Pronto: RUNE v${update.version} instalado. Fecha e abre o RUNE de novo pra usar a nova versão.`);
}
