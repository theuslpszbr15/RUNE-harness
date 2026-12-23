#!/usr/bin/env node
import './certificados.js';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {render} from 'ink';
import React from 'react';
import {App, VERSION, type ExitResult} from './App.js';
import {parseArgs} from './args.js';
import {listSessions, loadSession, type Session} from './sessions.js';
import {startWebUi} from './webui.js';
import {runHeadless} from './headless.js';
import {closeMcp} from './extras.js';
import {maskedUrl} from './ui/fit.js';
import {pastaAtualSegura, resolverPastaTrabalho} from './workdir.js';

const HELP = `rune [pasta] [opções]

  Abre o RUNE na pasta indicada (padrão: a atual) e pergunta se quer
  abrir também a versão web no navegador.

  ui [pasta]            abre a interface gráfica no navegador (só localhost)
  run "tarefa"          roda uma tarefa sem interface (--yes, --json, --plan)
  --port <n>            porta da interface gráfica (padrão: automática)
  --no-open             não abre o navegador sozinho
  -c, --continue        retoma a última conversa desta pasta
  -s, --session <id>    retoma uma conversa específica
  -v, --version         mostra a versão
  -h, --help            mostra esta ajuda

  Dentro dele: /connect conecta uma API ou o GitHub Copilot, /help mostra os atalhos.`;

// Alternate screen (like OpenCode): the shell's history stays untouched underneath and comes back on exit.
// Mouse reports drive scrolling; bracketed paste lets a multi-line paste arrive as text, not as Enter presses.
const ENTER = '\u001b[?1049h\u001b[2J\u001b[H\u001b[?1000h\u001b[?1006h\u001b[?2004h';
const LEAVE = '\u001b[?2004l\u001b[?1000l\u001b[?1006l\u001b[?1049l\u001b[?25h';

const rgb = (hex: string) => `\u001b[38;2;${Number.parseInt(hex.slice(1, 3), 16)};${Number.parseInt(hex.slice(3, 5), 16)};${Number.parseInt(hex.slice(5, 7), 16)}m`;
const RESET = '\u001b[0m';

function openBrowser(url: string): void {
	const [command, args] =
		process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
	spawn(command, args as string[], {detached: true, stdio: 'ignore', windowsHide: true}).unref();
}

function pastaDeAbertura(folder: string | undefined): string {
	const resolvida = resolverPastaTrabalho(folder ? resolve(folder) : pastaAtualSegura());
	if (resolvida.aviso) console.error(resolvida.aviso);
	return resolvida.root;
}

async function main(): Promise<void> {
	if (process.argv[2] === 'run') {
		process.exitCode = await runHeadless(process.argv.slice(3));
		return;
	}
	const options = parseArgs(process.argv.slice(2));
	if (options.version) return void console.log(VERSION);
	if (options.help) return void console.log(HELP);
	if (options.error) {
		console.error(`${options.error}\n\n${HELP}`);
		process.exitCode = 1;
		return;
	}
	if (options.ui) {
		const cwd = pastaDeAbertura(options.folder);
		const ui = await startWebUi({cwd, ...(options.port !== undefined ? {port: options.port} : {})});
		console.log(
			`\n  * RUNE v${VERSION} — interface gráfica\n\n  ${maskedUrl(ui.url)}\n\n  Só nesta máquina (127.0.0.1). O link completo, com token, abre direto no navegador e não é impresso aqui.${options.open ? '' : '\n  Sem --no-open o navegador abre sozinho.'} Ctrl+C encerra.\n`,
		);
		if (options.open) openBrowser(ui.url);
		await new Promise<void>(resolvePromise => {
			const stop = () => void ui.close().then(resolvePromise);
			process.once('SIGINT', stop);
			process.once('SIGTERM', stop);
		});
		return;
	}
	if (!process.stdin.isTTY || !process.stdout.isTTY) {
		console.error('O RUNE precisa de um terminal interativo.');
		process.exitCode = 1;
		return;
	}

	const cwd = pastaDeAbertura(options.folder);
	let initial: Session | undefined;
	if (options.session) {
		initial = loadSession(options.session);
		if (!initial) {
			console.error(`Conversa não encontrada: ${options.session}`);
			process.exitCode = 1;
			return;
		}
	} else if (options.continue) {
		initial = listSessions().find(item => item.cwd === cwd);
		if (!initial) console.error('Nenhuma conversa anterior nesta pasta; começando uma nova.');
	}

	let restored = false;
	const restore = () => {
		if (restored) return;
		restored = true;
		process.stdout.write(LEAVE);
	};
	process.on('exit', restore);
	process.stdout.write(ENTER);

	// Bare `rune`: the TUI opens first and asks about the web version; saying
	// yes starts the local web UI alongside, without leaving the terminal.
	let web: Awaited<ReturnType<typeof startWebUi>> | undefined;
	const onOpenWeb = async (): Promise<string> => {
		web ??= await startWebUi({cwd});
		openBrowser(web.url);
		return maskedUrl(web.url);
	};

	// Incremental rendering left stale rows behind when the screen switched from home to chat; full redraws
	// are already flicker-free because Ink wraps each frame in synchronized output.
	const app = render(
		<App cwd={cwd} {...(initial ? {initialSession: initial} : {})} askWeb={options.askWeb} onOpenWeb={onOpenWeb} />,
		{exitOnCtrlC: false},
	);
	try {
		const result = (await app.waitUntilExit()) as ExitResult | undefined;
		await web?.close().catch(() => undefined);
		await closeMcp();
		restore();
		const gold = rgb('#fab283');
		const muted = rgb('#808080');
		console.log(`\n  ${gold}* RUNE${RESET} ${muted}até a próxima.${RESET}`);
		if (result?.sessionId) console.log(`  ${muted}Continuar esta conversa:${RESET} rune -c ${muted}ou${RESET} rune -s ${result.sessionId}\n`);
		else console.log('');
	} catch (error) {
		await web?.close().catch(() => undefined);
		restore();
		console.error(error instanceof Error ? error.stack ?? error.message : String(error));
		process.exitCode = 1;
	}
}

await main();
