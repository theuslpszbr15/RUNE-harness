import assert from 'node:assert/strict';
import {test} from 'node:test';
import {render} from 'ink-testing-library';
import React from 'react';
import {themeById} from '../src/themes.ts';
import {BlockView, type Block} from '../src/ui/Blocks.tsx';
import {isLongToolOutput, relevantErrorLines, shouldOpenToolOutput, toolOutputMeta} from '../src/ui/toolOutput.ts';
import {PAGE_HTML} from '../src/webpage.ts';

const theme = themeById('rune');
const listing = Array.from({length: 40}, (_, i) => `pasta  item-${String(i).padStart(2, '0')}`).join('\n');

function frame(block: Block, details = false): string {
	const app = render(<BlockView block={block} theme={theme} showThinking={false} details={details} />);
	const screen = (app.lastFrame() ?? '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
	app.unmount();
	return screen;
}

test('saída de ferramenta: longa fecha, curta abre, erro mostra o trecho relevante', () => {
	assert.equal(isLongToolOutput(listing), true);
	assert.equal(isLongToolOutput('ok\npronto'), false);
	assert.match(toolOutputMeta(listing), /^40 linhas · /);
	assert.equal(shouldOpenToolOutput('done', listing, false), false);
	assert.equal(shouldOpenToolOutput('done', listing, true), true);
	assert.equal(shouldOpenToolOutput('done', 'ok', false), true);
	assert.equal(shouldOpenToolOutput('error', listing, false), true);
	assert.deepEqual(relevantErrorLines('linha comum\nError: quebrou aqui\noutra linha'), ['Error: quebrou aqui']);
});

test('TUI: listagem grande vira uma linha-resumo; /details expande', () => {
	const block: Block = {id: 1, turn: 1, kind: 'tool', name: 'list_directory', summary: 'listar .', status: 'done', output: listing};
	const closed = frame(block);
	assert.match(closed, /\[\+\] → Listar \./);
	assert.match(closed, /40 linhas/);
	assert.match(closed, /\/details para ver/);
	assert.doesNotMatch(closed, /item-00/);

	const open = frame(block, true);
	assert.match(open, /\[\-\] → Listar \./);
	assert.match(open, /item-00/);
	assert.match(open, /mais 28 linhas/);
});

test('TUI: saída curta aberta e erro abre no trecho relevante', () => {
	const short: Block = {id: 2, turn: 1, kind: 'tool', name: 'bash', summary: '$ echo oi', status: 'done', output: 'oi'};
	assert.match(frame(short), /oi/);

	const failed: Block = {
		id: 3,
		turn: 1,
		kind: 'tool',
		name: 'bash',
		summary: '$ npm test',
		status: 'error',
		output: `${listing}\nError: teste quebrou`,
	};
	const screen = frame(failed);
	assert.match(screen, /Error: teste quebrou/);
	assert.doesNotMatch(screen, /item-00/);
	assert.match(screen, /\/details para ver tudo/);
});

test('web: ferramenta colapsável com resumo, meta, preferência e erro em trecho', () => {
	assert.match(PAGE_HTML, /class="toolhead"/);
	assert.match(PAGE_HTML, /aria-expanded/);
	assert.match(PAGE_HTML, /ver saída/);
	assert.match(PAGE_HTML, /ver saída inteira/);
	assert.match(PAGE_HTML, /rune-tool-output-prefs/);
	assert.match(PAGE_HTML, /toolErrorExcerpt/);
	assert.match(PAGE_HTML, /\.tool \.out\{max-height:220px;overflow:auto/);
	assert.match(PAGE_HTML, /defaultToolOpen/);
});

test('web: passe forja — easing forte, blur-rise, onda de tema, blur em popover, dot de status', () => {
	assert.match(PAGE_HTML, /--ease:cubic-bezier\(\.2,0,0,1\)/);
	assert.match(PAGE_HTML, /@keyframes inb\{from\{opacity:0;transform:translateY\(14px\);filter:blur\(7px\)\}/);
	assert.match(PAGE_HTML, /startViewTransition/);
	assert.match(PAGE_HTML, /@keyframes vt-onda/);
	assert.match(PAGE_HTML, /backdrop-filter:blur\(24px\) saturate\(1\.4\)/);
	assert.match(PAGE_HTML, /\.tool\[data-status="running"\] \.tdot/);
	// Skipped on purpose: blinking bot and rotating beam read as broken here.
	assert.doesNotMatch(PAGE_HTML, /bt-pisca|@keyframes beam/);
});
