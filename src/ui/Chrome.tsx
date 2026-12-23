import {Box, Spacer, Text, useInput} from 'ink';
import React, {useEffect, useState} from 'react';
import {NAME} from '../art.js';
import type {Theme} from '../themes.js';
import type {AgentMode} from '../types.js';
import {MODE_LABEL, modeColor} from './Blocks.js';
import {formatElapsed, formatTokens, shortPath, sidebarWidth, spinnerFrame} from './fit.js';

// ASCII x: the multiplication X is missing from Consolas and shows as a box in cmd.
export const EXIT_BUTTON = ' x sair ';

export type SuggestionItem = {label: string; hint?: string};

export function Suggestions({theme, items, active, maxItems = 8}: {theme: Theme; items: SuggestionItem[]; active: number; maxItems?: number}) {
	if (items.length === 0) return null;
	const current = Math.min(active, items.length - 1);
	const shown = items.slice(0, maxItems);
	const width = Math.min(Math.max(...shown.map(item => item.label.length)) + 3, 44);
	return (
		<Box flexDirection="column" backgroundColor={theme.panel} paddingX={1}>
			{shown.map((item, index) => (
				<Box key={item.label} {...(index === current ? {backgroundColor: theme.primary} : {})} paddingX={1}>
					<Text wrap="truncate-end">
						<Text color={index === current ? theme.panel : theme.text} bold={index === current}>
							{item.label.padEnd(width)}
						</Text>
						{item.hint ? <Text color={index === current ? theme.panel : theme.muted}>{item.hint}</Text> : null}
					</Text>
				</Box>
			))}
		</Box>
	);
}

type FooterProps = {
	theme: Theme;
	selecting: boolean;
	cwd: string;
	branch: string | undefined;
	busy: boolean;
	auto: boolean;
	tokens: string | undefined;
	columns?: number;
};

/** One row: where you are on the left, what you can press on the right, and a clickable exit. */
export function Footer({theme, selecting, cwd, branch, busy, auto, tokens, columns = 100}: FooterProps) {
	const narrow = columns < 64;
	return (
		<Box paddingX={1}>
			<Box flexShrink={1} flexGrow={1} minWidth={0}>
				<Text color={theme.muted} wrap="truncate-start">
					{shortPath(cwd)}
					{branch ? <Text color={theme.secondary}> · {branch}</Text> : null}
				</Text>
			</Box>
			<Box flexShrink={0}>
				<Text color={theme.muted}>
					{selecting ? <Text color={theme.warn}>seleção · esc voltar · </Text> : null}
					{auto && !narrow ? <Text color={theme.warn}>autoaprovar ligado · </Text> : null}
					{auto && narrow ? <Text color={theme.warn}>auto · </Text> : null}
					{tokens && !narrow ? `${tokens} · ` : ''}
					{busy ? (
						<>
							<Text color={theme.text}>esc</Text> interromper ·{' '}
						</>
					) : null}
					{narrow ? null : (
						<>
							<Text color={theme.text}>ctrl+p</Text> comandos{' '}
						</>
					)}
				</Text>
				<Text backgroundColor={theme.element} color={theme.bad} bold>
					{EXIT_BUTTON}
				</Text>
			</Box>
		</Box>
	);
}

export type Phase = 'aguardando' | 'pensando' | 'gerando' | 'trabalhando' | 'aprovacao';
type StatusProps = {theme: Theme; since: number; thinking: string; tool: string | undefined; phase?: Phase};
const PHASE_LABEL: Record<Phase, string> = {
	aguardando: 'aguardando o modelo',
	pensando: 'pensando',
	gerando: 'gerando a resposta',
	trabalhando: 'trabalhando',
	aprovacao: 'esperando tua aprovação',
};

export function StatusLine({theme, since, thinking, tool, phase, waitLabel}: StatusProps & {waitLabel?: string}) {
	// Its own clock: only this line redraws while the spinner turns, not the whole screen.
	const [tick, setTick] = useState(0);
	useEffect(() => {
		const timer = setInterval(() => setTick(count => count + 1), 90);
		return () => clearInterval(timer);
	}, []);
	const seconds = Math.floor((Date.now() - since) / 1000);
	// Approval outranks the tool name: that is what the user must act on.
	const label = phase === 'aprovacao' ? PHASE_LABEL.aprovacao : (tool ?? waitLabel ?? PHASE_LABEL[phase ?? (thinking ? 'pensando' : 'aguardando')]);
	const dots = '.'.repeat(1 + (Math.floor(tick / 4) % 3));
	const lastThought = thinking.trim().split('\n').at(-1)?.trim() ?? '';
	return (
		<Box flexDirection="column" paddingLeft={3} marginTop={1}>
			<Text color={theme.muted} wrap="truncate-end">
				<Text color={theme.primary}>{spinnerFrame(tick)}</Text> {label}
				{tool && phase !== 'aprovacao' ? '' : dots} · {formatElapsed(seconds)}
				{seconds >= 20 && !tool ? ' · modelos de raciocínio podem demorar' : ''}
			</Text>
			{lastThought ? (
				<Text italic color={theme.muted} wrap="truncate-end">
					{'  > '}
					{lastThought}
				</Text>
			) : null}
		</Box>
	);
}

type SidebarProps = {
	theme: Theme;
	title: string;
	context: number;
	limit: number | undefined;
	total: number;
	cost?: string;
	model: string;
	provider: string;
	mode: AgentMode;
	auto: boolean;
	files: string[];
	branch: string | undefined;
	version: string;
	columns?: number;
	rows?: number;
};

function Heading({theme, children, marginTop = 1}: {theme: Theme; children: string; marginTop?: number}) {
	return (
		<Box marginTop={marginTop}>
			<Text bold color={theme.text}>
				{children}
			</Text>
		</Box>
	);
}

const SIDEBAR_SHORTCUTS: [string, string][] = [
	['ctrl+p', 'comandos'],
	['tab', 'Construir / Planejar'],
	['@arquivo', 'anexar do projeto'],
	['!comando', 'rodar no terminal'],
	['esc', 'interromper'],
	['/help', 'todos os atalhos'],
];

export function Sidebar({theme, title, context, limit, total, cost, model, provider, mode, auto, files, branch, version, columns = 120, rows = 40}: SidebarProps) {
	const percent = limit ? Math.min(100, Math.round((context / limit) * 100)) : undefined;
	const barWidth = 20;
	const filled = percent === undefined ? 0 : Math.round((percent / 100) * barWidth);
	return (
		<Box width={sidebarWidth(columns)} flexShrink={0} flexDirection="column" backgroundColor={theme.panel} paddingX={2} paddingY={1}>
			<Text bold color={theme.text} wrap="truncate-end">
				{title}
			</Text>

			<Heading theme={theme}>Contexto</Heading>
			<Text color={theme.muted}>{formatTokens(context)} tokens</Text>
			{percent === undefined ? null : (
				<>
					<Text color={percent >= 80 ? theme.warn : theme.primary}>
						{'#'.repeat(filled)}
						<Text color={theme.border}>{'-'.repeat(barWidth - filled)}</Text>
					</Text>
					<Text color={percent >= 80 ? theme.warn : theme.muted}>
						{percent}% de {formatTokens(limit ?? 0)}
					</Text>
				</>
			)}
			<Text color={theme.muted}>{formatTokens(total)} na conversa</Text>
			{cost ? <Text color={theme.muted}>{cost}</Text> : null}

			<Heading theme={theme}>Modelo</Heading>
			<Text color={theme.text} wrap="truncate-end">
				{model || 'nenhum'}
			</Text>
			{provider ? (
				<Text color={theme.muted} wrap="truncate-end">
					{provider}
				</Text>
			) : null}

			<Heading theme={theme}>Modo</Heading>
			<Text wrap="truncate-end">
				<Text color={modeColor(theme, mode)}>{MODE_LABEL[mode]}</Text>
				{auto ? <Text color={theme.warn}> · autoaprovar ligado</Text> : null}
			</Text>

			<Heading theme={theme}>Arquivos alterados</Heading>
			{files.length === 0 ? <Text color={theme.muted}>nenhum</Text> : null}
			{files.slice(-8).map(file => (
				<Text key={file} color={theme.muted} wrap="truncate-start">
					{file}
				</Text>
			))}

			{rows >= 28 ? <Heading theme={theme} marginTop={rows >= 44 ? 4 : 1}>Atalhos</Heading> : null}
			{rows >= 28
				? SIDEBAR_SHORTCUTS.map(([keys, what]) => (
						<Text key={keys} wrap="truncate-end">
							<Text color={theme.text}>{keys.padEnd(10)}</Text>
							<Text color={theme.muted}>{what}</Text>
						</Text>
					))
				: null}
			{rows >= 36 ? <Heading theme={theme} marginTop={rows >= 44 ? 2 : 1}>Comandos</Heading> : null}
			{rows >= 36
				? ([
						['/connect', 'provedor'],
						['/models', 'modelo'],
						['/sessions', 'conversas'],
						['/themes', 'tema'],
						['/new', 'nova conversa'],
						['/undo', 'desfazer'],
					] as [string, string][]).map(([keys, what]) => (
						<Text key={keys} wrap="truncate-end">
							<Text color={theme.text}>{keys.padEnd(10)}</Text>
							<Text color={theme.muted}>{what}</Text>
						</Text>
					))
				: null}

			<Spacer />
			{branch ? (
				<Text color={theme.secondary} wrap="truncate-end">
					git: {branch}
				</Text>
			) : null}
			<Text color={theme.muted}>
				<Text color={theme.primary}>* </Text>
				{NAME} {version}
			</Text>
		</Box>
	);
}

type ApprovalProps = {theme: Theme; name: string; summary: string; canAlways?: boolean; onAnswer: (allow: boolean, scope?: 'tool' | 'all') => void};

export function ApprovalBox({theme, name, summary, canAlways = name !== 'bash', onAnswer}: ApprovalProps) {
	useInput((input, key) => {
		// A paste must never answer for the user.
		if (input.length > 1) return;
		if (input === 'A') return onAnswer(true, 'all');
		const letter = input.toLowerCase();
		if (letter === 's' || letter === 'y' || key.return) onAnswer(true);
		else if (letter === 'a' && canAlways) onAnswer(true, 'tool');
		else if (letter === 'n' || key.escape) onAnswer(false);
	});
	return (
		<Box flexDirection="column" backgroundColor={theme.panel} borderStyle="single" borderColor={theme.warn} paddingX={2} paddingY={1}>
			<Text bold color={theme.warn}>
				Permitir esta ação?
			</Text>
			<Text color={theme.text}>{summary}</Text>
			<Box marginTop={1}>
				<Text color={theme.muted}>
					{canAlways ? <><Text color={theme.ok}>s</Text> sim · <Text color={theme.secondary}>a</Text> sempre {name} · </> : <><Text color={theme.ok}>s</Text> sim · </>}<Text color={theme.warn}>A</Text> autoaprovar tudo · <Text color={theme.bad}>n</Text> não
				</Text>
			</Box>
		</Box>
	);
}

/** Asked once when the TUI opens from a bare `rune`: also open the web UI? */
export function WebPromptBox({theme, onAnswer}: {theme: Theme; onAnswer: (open: boolean) => void}) {
	useInput((input, key) => {
		if (input.length > 1) return;
		const letter = input.toLowerCase();
		if (letter === 's' || letter === 'y' || key.return) onAnswer(true);
		else if (letter === 'n' || key.escape) onAnswer(false);
	});
	return (
		<Box flexDirection="column" backgroundColor={theme.panel} borderStyle="single" borderColor={theme.primary} paddingX={2} paddingY={1}>
			<Text bold color={theme.text}>
				Abrir também a versão web?
			</Text>
			<Text color={theme.muted}>A interface gráfica abre no navegador (só nesta máquina) e a TUI continua aqui. O link com token não aparece na tela.</Text>
			<Box marginTop={1}>
				<Text color={theme.muted}>
					<Text color={theme.ok}>s</Text> sim, abrir no navegador · <Text color={theme.bad}>n</Text> não, só a TUI
				</Text>
			</Box>
		</Box>
	);
}
