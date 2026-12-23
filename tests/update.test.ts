import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {checkForUpdate, compareVersions, parseVersion, performUpdate, planUpdate, UPDATE_REPO} from '../src/update.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});

test('update: comparacao de versao', () => {
	assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
	assert.deepEqual(parseVersion('0.2'), [0, 2, 0]);
	assert.equal(parseVersion('banana'), null);
	assert.ok(compareVersions('0.2.0', '0.1.9') > 0);
	assert.ok(compareVersions('v0.1.2', '0.1.2') === 0);
	assert.ok(compareVersions('0.1.1', '0.1.2') < 0);
	assert.ok(compareVersions('1.0.0', '0.9.9') > 0);
});

test('update: detecta release nova no repo certo, sem chave', async () => {
	delete process.env['RUNE_FAKE_UPDATE'];
	delete process.env['RUNE_NO_UPDATE_CHECK'];
	const urls: string[] = [];
	const falso = (async (url: string, init?: RequestInit) => {
		urls.push(String(url));
		assert.equal((init?.headers as Record<string, string>)['Authorization'], undefined);
		return json({tag_name: 'v0.2.0', html_url: 'https://github.com/x/y/releases/v0.2.0', tarball_url: 'https://api.github.com/tarball', body: 'novidades'});
	}) as typeof fetch;
	const info = await checkForUpdate('0.1.2', falso);
	assert.equal(UPDATE_REPO, 'theuslpszbr15/RUNE-harness');
	assert.equal(urls[0], 'https://api.github.com/repos/theuslpszbr15/RUNE-harness/releases/latest');
	assert.equal(info?.version, '0.2.0');
	assert.equal(info?.tag, 'v0.2.0');
});

test('update: sem versao nova, sem aviso', async () => {
	const falso = (async () => json({tag_name: 'v0.1.2'})) as typeof fetch;
	assert.equal(await checkForUpdate('0.1.2', falso), null);
	const velha = (async () => json({tag_name: 'v0.1.0'})) as typeof fetch;
	assert.equal(await checkForUpdate('0.1.2', velha), null);
});

test('update: offline ou erro do GitHub = silencio, sem excecao', async () => {
	const offline = (async () => {
		throw new Error('sem rede');
	}) as typeof fetch;
	assert.equal(await checkForUpdate('0.1.2', offline), null);
	const limite = (async () => json({message: 'rate limited'}, 403)) as typeof fetch;
	assert.equal(await checkForUpdate('0.1.2', limite), null);
});

test('update: sem release, cai pra tag mais nova', async () => {
	const falso = (async (url: string) =>
		String(url).includes('/releases/latest') ? json({message: 'Not Found'}, 404) : json([{name: 'v0.3.0', tarball_url: 'https://api.github.com/tarball'}])) as typeof fetch;
	const info = await checkForUpdate('0.1.2', falso);
	assert.equal(info?.version, '0.3.0');
});

test('update: plano git x tarball', () => {
	const dir = mkdtempSync(join(tmpdir(), 'rune-update-plan-'));
	try {
		assert.equal(planUpdate(dir).kind, 'tarball');
		mkdirSync(join(dir, '.git'));
		const plano = planUpdate(dir);
		assert.equal(plano.kind, 'git');
		assert.match(plano.steps.join(' '), /git pull/);
	} finally {
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('update: /update em checkout git roda pull, install e build (mock)', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'rune-update-git-'));
	mkdirSync(join(dir, '.git'));
	const comandos: string[] = [];
	const progresso: string[] = [];
	try {
		await performUpdate(
			{version: '0.2.0', tag: 'v0.2.0', url: 'https://example.invalid', tarballUrl: 'https://example.invalid/tar'},
			{dir, run: async (command, args) => void comandos.push(`${command} ${args.join(' ')}`), onProgress: line => progresso.push(line)},
		);
		assert.deepEqual(comandos.slice(0, 1), ['git pull --ff-only']);
		assert.match(comandos[1] ?? '', /npm(\.cmd)? install/);
		assert.match(comandos[2] ?? '', /npm(\.cmd)? run build/);
		assert.match(progresso.join('\n'), /v0\.2\.0 instalado/);
	} finally {
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('update: tarball substitui o programa e preserva .rune e node_modules', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'rune-update-tar-'));
	mkdirSync(join(dir, '.rune'), {recursive: true});
	mkdirSync(join(dir, 'node_modules'), {recursive: true});
	writeFileSync(join(dir, '.rune', 'config.json'), '{"meu":true}');
	writeFileSync(join(dir, 'node_modules', 'pacote.txt'), 'fica');
	writeFileSync(join(dir, 'velho.txt'), 'velho');
	// Real tarball built with the system tar, like GitHub's: one top folder inside.
	const fonte = mkdtempSync(join(tmpdir(), 'rune-update-fonte-'));
	const topo = join(fonte, 'theuslpszbr15-RUNE-harness-abc123');
	mkdirSync(topo, {recursive: true});
	writeFileSync(join(topo, 'novo.txt'), 'novo');
	writeFileSync(join(topo, 'package.json'), '{"version":"0.2.0"}');
	const {execFileSync} = await import('node:child_process');
	const arquivo = join(fonte, 'rune.tar.gz');
	execFileSync('tar', ['-czf', 'rune.tar.gz', '-C', fonte, 'theuslpszbr15-RUNE-harness-abc123'], {cwd: fonte});
	const comandos: string[] = [];
	try {
		await performUpdate(
			{version: '0.2.0', tag: 'v0.2.0', url: 'https://example.invalid', tarballUrl: 'https://example.invalid/tar'},
			{
				dir,
				fetchImpl: (async () => new Response(readFileSync(arquivo), {status: 200})) as typeof fetch,
				run: async (command, args, cwd) => {
					comandos.push(`${command} ${args.join(' ')}`);
					if (command === 'tar') execFileSync('tar', args, {cwd});
				},
			},
		);
		assert.equal(readFileSync(join(dir, 'novo.txt'), 'utf8'), 'novo');
		assert.match(readFileSync(join(dir, 'package.json'), 'utf8'), /0\.2\.0/);
		assert.equal(readFileSync(join(dir, '.rune', 'config.json'), 'utf8'), '{"meu":true}');
		assert.equal(readFileSync(join(dir, 'node_modules', 'pacote.txt'), 'utf8'), 'fica');
		assert.ok(existsSync(join(dir, 'velho.txt')), 'arquivo que so existia local nao e apagado');
		assert.match(comandos.join('\n'), /npm(\.cmd)? install/);
	} finally {
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
		rmSync(fonte, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});
