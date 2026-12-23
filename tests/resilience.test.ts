import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {runTurn, type AgentEvent} from '../src/agent.js';
import {RateLimitError, type Provider} from '../src/types.js';
import {PAGE_HTML} from '../src/webpage.js';

process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-res-home-'));

function projeto(): string {
	return mkdtempSync(join(tmpdir(), 'rune-res-proj-'));
}

function provider(chat: Provider['chat']): Provider {
	return {id: 'fake', chat, async listModels() { return []; }} as unknown as Provider;
}

async function turno(p: Provider, events: AgentEvent[]) {
	return runTurn({
		provider: p,
		model: 'fake',
		mode: 'build',
		history: [{role: 'user', content: 'oi'}],
		root: projeto(),
		signal: new AbortController().signal,
		approve: async () => true,
		onEvent: e => events.push(e),
	});
}

test('resiliencia: provedor que trava gera waiting e timeout claro, nunca mudo', async () => {
	process.env['RUNE_IDLE_TIMEOUT_MS'] = '600';
	process.env['RUNE_WAITING_AFTER_MS'] = '150';
	try {
		const events: AgentEvent[] = [];
		const travado = provider(() => new Promise(() => {})); // never answers, ignores signal
		await assert.rejects(turno(travado, events), /parou de responder|tentando de novo|provedor/i);
		assert.ok(events.some(e => e.type === 'waiting'), 'heartbeat waiting emitido');
	} finally {
		delete process.env['RUNE_IDLE_TIMEOUT_MS'];
		delete process.env['RUNE_WAITING_AFTER_MS'];
	}
});

test('resiliencia: 429 espera com contagem visivel e tenta de novo sozinho', async () => {
	let chamadas = 0;
	const events: AgentEvent[] = [];
	const p = provider(async () => {
		chamadas += 1;
		if (chamadas === 1) throw new RateLimitError(Date.now() + 2_100);
		return {text: 'voltei', toolCalls: []};
	});
	const added = await turno(p, events);
	assert.equal(chamadas, 2);
	assert.ok(events.some(e => e.type === 'retry' && /tentando de novo em \d+s/.test(e.reason)), 'contagem do 429 visivel');
	assert.equal(added.at(-1)?.content, 'voltei');
});

test('resiliencia: pagina mostra fase fixa, espera do provedor e botao tentar de novo', () => {
	assert.match(PAGE_HTML, /position:sticky/);
	assert.match(PAGE_HTML, /Esperando o provedor/);
	assert.match(PAGE_HTML, /Tentar de novo/);
	assert.match(PAGE_HTML, /scrollIntoView/);
});

import {shellCandidates, shellCommand, runShell} from '../src/tools.js';

test('terminal windows: fallback powershell System32, pwsh, cmd, nomes no PATH', () => {
	const env = {SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files'};
	const nenhum = shellCandidates('win32', env, () => false);
	assert.deepEqual(nenhum.map(c => c.file), ['powershell.exe', 'pwsh', 'cmd.exe'], 'sem arquivo verificado, tenta pelo PATH');
	const soCmd = shellCandidates('win32', env, p => p.endsWith('cmd.exe'));
	assert.match(soCmd[0]!.file, /System32[\\/]cmd\.exe$/, 'cmd absoluto vem primeiro quando e o que existe');
	const todos = shellCandidates('win32', env, () => true);
	assert.match(todos[0]!.file, /WindowsPowerShell[\\/]v1\.0[\\/]powershell\.exe$/);
	assert.equal(todos[1]!.kind, 'pwsh');
	assert.equal(todos[2]!.kind, 'cmd');
	assert.match(shellCommand(todos[2]!, 'git --version').join(' '), /chcp 65001>nul & git --version/);
	assert.match(shellCommand(todos[0]!, 'git --version').join(' '), /OutputEncoding.*git --version/);
	assert.deepEqual(shellCandidates('linux', env, () => false).map(c => c.file), ['sh']);
});

test('terminal: comando roda de verdade e devolve saida com codigo', async () => {
	const out = await runShell('echo rune-terminal-ok', projeto(), new AbortController().signal, 10_000);
	assert.match(out, /rune-terminal-ok/);
	assert.match(out, /código de saída 0/);
});
