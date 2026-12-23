import {Box, Text} from 'ink';
import React, {memo} from 'react';
import type {ToolStatus} from '../agent.js';
import type {Theme} from '../themes.js';
import type {AgentMode} from '../types.js';
import {Markdown} from './Markdown.js';
import {isLongToolOutput, relevantErrorLines, shouldOpenToolOutput, toolOutputLines, toolOutputMeta} from './toolOutput.js';

export type Block =
	| {id: number; turn: number; kind: 'user'; text: string; mode: AgentMode; attached: string[]}
	| {id: number; turn: number; kind: 'assistant'; text: string}
	| {id: number; turn: number; kind: 'thinking'; text: string}
	| {id: number; turn: number; kind: 'tool'; name: string; summary: string; status: ToolStatus; output?: string}
	| {id: number; turn: number; kind: 'turn'; mode: AgentMode; model: string; seconds: number; interrupted: boolean}
	| {id: number; turn: number; kind: 'notice'; text: string; tone: 'info' | 'error' | 'ok'};

/** A block before it gets its id; Omit alone would collapse the union. */
export type NewBlock = Block extends infer B ? (B extends Block ? Omit<B, 'id' | 'turn'> : never) : never;

export const MODE_LABEL: Record<AgentMode, string> = {build: 'Construir', plan: 'Planejar'};

export function modeColor(theme: Theme, mode: AgentMode): string {
	return mode === 'build' ? theme.primary : theme.accent;
}

/** Arrows for files, ? for search, $ for the shell: all present in Consolas, unlike dingbats. */
export function toolLabel(name: string, summary: string): {icon: string; text: string} {
	const target = summary.replace(/^(ler|listar|gravar|editar)\s+/, '');
	switch (name) {
		case 'read_file':
			return {icon: '→', text: `Ler ${target}`};
		case 'list_directory':
			return {icon: '→', text: `Listar ${target}`};
		case 'search_files':
			return {icon: '?', text: summary.replace(/^buscar/, 'Buscar')};
		case 'write_file':
			return {icon: '←', text: `Gravar ${target}`};
		case 'edit_file':
			return {icon: '←', text: `Editar ${target}`};
		case 'bash':
			return {icon: '$', text: summary.replace(/^\$\s*/, '')};
		default:
			return {icon: '>', text: summary};
	}
}

function ToolView({block, theme, details}: {block: Extract<Block, {kind: 'tool'}>; theme: Theme; details: boolean}) {
	const {icon, text} = toolLabel(block.name, block.summary);
	const failed = block.status === 'error';
	const denied = block.status === 'denied';
	const lines = toolOutputLines(block.output);
	const long = isLongToolOutput(block.output);
	const open = shouldOpenToolOutput(block.status, block.output, details);
	const excerpt = failed || denied ? relevantErrorLines(block.output) : [];
	const visible = failed || denied ? (details ? lines.slice(0, 12) : excerpt) : lines.slice(0, 12);
	const meta = toolOutputMeta(block.output);
	return (
		<Box flexDirection="column" paddingLeft={3}>
			<Text color={failed ? theme.bad : denied ? theme.warn : theme.muted} wrap="truncate-end">
				<Text color={failed ? theme.bad : denied ? theme.warn : theme.secondary}>
					{lines.length > 0 ? `${open ? '[-]' : '[+]'} ${icon}` : icon}
				</Text>{' '}
				{text}
				{meta ? `  · ${meta}` : ''}
				{denied ? '  (negado)' : ''}
				{long && !open ? '  · /details para ver' : ''}
			</Text>
			{open && visible.length > 0 ? (
				<Box flexDirection="column" backgroundColor={theme.panel} paddingX={1} marginLeft={2}>
					{visible.map((line, index) => (
						<Text key={index} color={failed ? theme.bad : theme.muted} wrap="truncate-end">
							{line.slice(0, 300)}
						</Text>
					))}
					{lines.length > visible.length ? (
						<Text color={theme.muted}>
							… mais {lines.length - visible.length} linhas{details ? '' : ' · /details para ver tudo'}
						</Text>
					) : null}
				</Box>
			) : null}
		</Box>
	);
}

type Props = {block: Block; theme: Theme; showThinking: boolean; details: boolean};

export const BlockView = memo(function BlockView({block, theme, showThinking, details}: Props) {
	switch (block.kind) {
		case 'user':
			return (
				<Box
					flexDirection="column"
					marginTop={1}
					backgroundColor={theme.element}
					borderStyle="single"
					borderColor={theme.element}
					paddingX={2}
				>
					<Text color={theme.text}>{block.text}</Text>
					{block.attached.length > 0 ? <Text color={theme.muted}>anexado: {block.attached.join(', ')}</Text> : null}
				</Box>
			);
		case 'assistant':
			return (
				<Box marginTop={1} paddingLeft={3}>
					<Markdown text={block.text} theme={theme} />
				</Box>
			);
		case 'thinking':
			return showThinking ? (
				<Box marginTop={1} paddingLeft={3}>
					<Text italic color={theme.muted}>
						* Pensou: {block.text.trim()}
					</Text>
				</Box>
			) : null;
		case 'tool':
			return <ToolView block={block} theme={theme} details={details} />;
		case 'turn':
			return (
				<Box marginTop={1} paddingLeft={3}>
					<Text color={theme.muted}>
						<Text color={modeColor(theme, block.mode)}>* </Text>
						{MODE_LABEL[block.mode]} · {block.model} · {block.seconds.toFixed(1)}s{block.interrupted ? ' · interrompido' : ''}
					</Text>
				</Box>
			);
		case 'notice':
			return (
				<Box marginTop={1} paddingLeft={3}>
					<Text color={block.tone === 'error' ? theme.bad : block.tone === 'ok' ? theme.ok : theme.muted}>{block.text}</Text>
				</Box>
			);
	}
});
