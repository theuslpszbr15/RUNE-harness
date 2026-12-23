import {Box, Text} from 'ink';
import React from 'react';
import type {Theme} from '../themes.js';
import type {AgentMode} from '../types.js';
import {MODE_LABEL, modeColor} from './Blocks.js';
import {Input} from './Input.js';

type Props = {
	theme: Theme;
	value: string;
	onChange: (value: string) => void;
	onSubmit: (value: string) => void;
	mode: AgentMode;
	model: string;
	provider: string;
	busy: boolean;
	focus: boolean;
	/** Terminal width, so the placeholder and meta row shrink instead of wrapping mid-word. */
	columns?: number;
};

/**
 * Composer: single-line box border (the rounded corners are missing from
 * Consolas and show as boxes in cmd), input on top, one meta row below with
 * mode/model on the left and the send action pinned to the right edge.
 */
export function Prompt({theme, value, onChange, onSubmit, mode, model, provider, busy, focus, columns = 100}: Props) {
	const narrow = columns < 64;
	const placeholder = busy
		? narrow
			? 'Trabalhando… próxima mensagem'
			: 'Trabalhando… escreva a próxima mensagem'
		: narrow
			? 'Pergunte qualquer coisa…'
			: 'Pergunte qualquer coisa… (@ arquivo · ! terminal)';
	return (
		<Box flexDirection="column" borderStyle="single" borderColor={focus ? theme.primary : theme.border} paddingX={narrow ? 1 : 2}>
			<Input value={value} onChange={onChange} onSubmit={onSubmit} focus={focus} color={theme.text} dim={theme.muted} placeholder={placeholder} />
			<Box justifyContent="space-between">
				<Box flexShrink={1} minWidth={0}>
					<Text wrap="truncate-end">
						<Text bold color={modeColor(theme, mode)}>
							{MODE_LABEL[mode]}
						</Text>
						{model ? (
							<>
								<Text color={theme.text}> · {model}</Text>
								{provider && !narrow ? <Text color={theme.muted}> · {provider}</Text> : null}
							</>
						) : (
							<Text color={theme.muted}>{narrow ? ' · /connect' : ' · nenhum modelo · /connect'}</Text>
						)}
					</Text>
				</Box>
				<Box flexShrink={0} marginLeft={2}>
					<Text backgroundColor={theme.primary} color="#ffffff" bold>
						{' ↑ '}
					</Text>
				</Box>
			</Box>
		</Box>
	);
}
