import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, before, test} from 'node:test';
import {CheckpointStore, checkpointDir, ehSegredo} from '../src/checkpoint.ts';
import {EXIT_OK, EXIT_TASK_ERROR, EXIT_USAGE, parseRunArgs, runHeadless, type HeadlessExecutor} from '../src/headless.ts';
import {
	ReasoningCollector,
	deserializeMessages,
	historyForModel,
	reasoningBlocks,
	serializeMessages,
	withReasoning,
} from '../src/reasoning.ts';
import type {Message} from '../src/types.ts';

let home = '';
let work = '';

before(() => {
	home = mkdtempSync(join(tmpdir(), 'rune-checkpoint-home-'));
	work = mkdtempSync(join(tmpdir(), 'rune-checkpoint-work-'));
});

after(() => {
	rmSync(home, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	rmSync(work, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
});

const SESSION = '2026-12-22t22-00-00-000z';
let sessionCounter = 0;
const freshSession = () => `${SESSION}-${sessionCounter += 1}`;

test('checkpoint: undo restaura depois de reiniciar (nova instância) e apaga arquivo criado', () => {
	const session = freshSession();
	const editado = join(work, 'editado.txt');
	const criado = join(work, 'criado.txt');
	writeFileSync(editado, 'original\n', 'utf8');
	rmSync(criado, {force: true});

	const store = new CheckpointStore(session, {home});
	const turn = store.beginTurn({prompt: 'mexe nos arquivos', historyLength: 2});
	assert.equal(store.beforeWrite(editado, turn.id).ok, true);
	assert.equal(store.beforeWrite(criado, turn.id).ok, true);
	// Segunda escrita no mesmo turno não sobrescreve o estado original guardado.
	writeFileSync(editado, 'mudado uma vez\n', 'utf8');
	const dedup = store.beforeWrite(editado, turn.id);
	assert.equal(dedup.ok && dedup.deduped, true);
	writeFileSync(editado, 'mudado de novo\n', 'utf8');
	writeFileSync(criado, 'novo\n', 'utf8');

	// "Reinício": instância nova, só o disco em comum.
	const reopened = new CheckpointStore(session, {home});
	assert.equal(reopened.peekUndo()?.files, 2);
	const undone = reopened.undoLast();
	assert.equal(undone?.restored, 2);
	assert.equal(undone?.prompt, 'mexe nos arquivos');
	assert.equal(undone?.historyLength, 2);
	assert.deepEqual(undone?.errors, []);
	assert.equal(readFileSync(editado, 'utf8'), 'original\n');
	assert.equal(existsSync(criado), false);
	assert.equal(reopened.undoLast(), undefined);
});

test('checkpoint: segredo nunca é copiado e o aviso explica', () => {
	const session = freshSession();
	const warnings: string[] = [];
	const store = new CheckpointStore(session, {home, onWarn: message => warnings.push(message)});
	store.beginTurn({prompt: 'x'});
	for (const name of ['.env', '.env.local', 'chave.pem', 'id_rsa.key', 'credentials.json', 'prod.env', 'app-secret.txt']) {
		const path = join(work, name);
		writeFileSync(path, 'valor-que-nao-pode-vazar', 'utf8');
		const result = store.beforeWrite(path);
		assert.equal(result.ok, false, name);
		assert.equal(!result.ok && result.reason, 'segredo', name);
		assert.equal(ehSegredo(path), true, name);
	}
	assert.equal(warnings.length, 7);
	assert.match(warnings[0] ?? '', /arquivo sensível nunca é copiado/);
	// Nada do conteúdo foi parar na pasta de checkpoints.
	const dir = checkpointDir(session, home);
	const blobs = existsSync(join(dir, 'blobs')) ? readdirSync(join(dir, 'blobs')) : [];
	assert.deepEqual(blobs, []);
	assert.ok(!readFileSync(join(dir, 'index.json'), 'utf8').includes('valor-que-nao-pode-vazar'));
});

test('checkpoint: limpeza respeita limite de turnos e de tamanho', () => {
	const session = freshSession();
	const store = new CheckpointStore(session, {home, maxTurns: 3, maxBytes: 10_000});
	for (let index = 0; index < 5; index += 1) {
		const path = join(work, `limpeza-${index}.txt`);
		writeFileSync(path, `conteúdo ${index}`, 'utf8');
		const turn = store.beginTurn({prompt: `turno ${index}`});
		store.beforeWrite(path, turn.id);
	}
	assert.equal(store.stats().turns, 3);
	assert.deepEqual(store.listTurns().map(turn => turn.prompt), ['turno 2', 'turno 3', 'turno 4']);
	// Blobs dos turnos apagados somem junto.
	const blobs = readdirSync(join(checkpointDir(session, home), 'blobs'));
	assert.equal(blobs.length, 3);

	const bySize = new CheckpointStore(freshSession(), {home, maxTurns: 50, maxBytes: 25});
	for (let index = 0; index < 4; index += 1) {
		const path = join(work, `tamanho-${index}.txt`);
		writeFileSync(path, 'x'.repeat(10), 'utf8');
		const turn = bySize.beginTurn({prompt: `t${index}`});
		bySize.beforeWrite(path, turn.id);
	}
	assert.ok(bySize.stats().bytes <= 25, `bytes=${bySize.stats().bytes}`);
	assert.equal(bySize.peekUndo()?.prompt, 't3', 'o turno mais novo nunca é limpo');
});

test('checkpoint: índice adulterado não escreve fora do caminho registrado', () => {
	const session = freshSession();
	const alvo = join(work, 'alvo.txt');
	writeFileSync(alvo, 'antes', 'utf8');
	const store = new CheckpointStore(session, {home});
	const turn = store.beginTurn({prompt: 'x'});
	store.beforeWrite(alvo, turn.id);
	writeFileSync(alvo, 'depois', 'utf8');

	// Adultera o índice: caminho relativo, segredo e blob escapando da pasta.
	const indexPath = join(checkpointDir(session, home), 'index.json');
	const index = JSON.parse(readFileSync(indexPath, 'utf8')) as {turns: {entries: Record<string, unknown>[]}[]};
	const entry = index.turns[0]?.entries[0];
	assert.ok(entry);
	entry['path'] = '../fora.txt';
	entry['blob'] = '../../etc/passwd';
	writeFileSync(indexPath, JSON.stringify(index), 'utf8');

	const undone = new CheckpointStore(session, {home}).undoLast();
	assert.equal(undone?.restored, 0);
	assert.equal(undone?.errors.length, 1);
	assert.equal(readFileSync(alvo, 'utf8'), 'depois', 'nada foi restaurado no lugar errado');
	assert.equal(existsSync(join(work, '..', 'fora.txt')), false);
});

test('raciocínio: ida e volta na sessão, sessão antiga sem o campo e campo legado', () => {
	const messages: Message[] = [
		{role: 'user', content: 'oi'},
		withReasoning({role: 'assistant', content: 'olá'}, 'pensando bem…'),
		{role: 'assistant', content: 'sem raciocínio'},
	];
	const saved = JSON.parse(JSON.stringify(serializeMessages(messages))) as unknown;
	const loaded = deserializeMessages(saved);
	assert.equal(loaded[1]?.reasoning, 'pensando bem…');
	assert.equal(loaded[2]?.reasoning, undefined);
	assert.ok(!JSON.stringify(serializeMessages([{role: 'assistant', content: 'x'}])).includes('reasoning'));

	// Sessão antiga: nenhum campo de raciocínio, carrega igual.
	const antiga = deserializeMessages([{role: 'user', content: 'a'}, {role: 'assistant', content: 'b'}]);
	assert.deepEqual(antiga, [{role: 'user', content: 'a'}, {role: 'assistant', content: 'b'}]);

	// Rascunhos com outro nome migram; lixo é descartado sem quebrar.
	const legado = deserializeMessages([
		{role: 'assistant', content: 'b', thinking: 'pensamento legado'},
		{role: 'assistant', content: 'c', reasoningContent: 'outro nome'},
		{role: 'user', content: 'd', reasoning: 'usuário não tem raciocínio salvo'},
		{role: 'estranho', content: 'e'},
		'nem objeto',
	]);
	assert.equal(legado[0]?.reasoning, 'pensamento legado');
	assert.equal(legado[1]?.reasoning, 'outro nome');
	assert.equal(legado[2]?.reasoning, undefined);
	assert.equal(legado.length, 3);
	assert.deepEqual(deserializeMessages('não é lista'), []);
});

test('raciocínio: histórico pro modelo não reenvia por padrão, UI mantém visível', () => {
	const messages = [
		{role: 'user', content: 'faz aí'} as Message,
		withReasoning({role: 'assistant', content: 'feito', toolCalls: [{id: '1', name: 'bash', arguments: '{}'}]}, 'plano secreto'),
		withReasoning({role: 'assistant', content: 'pronto'}, 'conferindo'),
	];
	const padrao = historyForModel(messages);
	assert.ok(!JSON.stringify(padrao).includes('plano secreto'));
	assert.ok(!JSON.stringify(padrao).includes('reasoning'));
	const comToolCalls = historyForModel(messages, {includeReasoning: 'tool-calls'});
	assert.equal((comToolCalls[1] as {reasoning?: string}).reasoning, 'plano secreto');
	assert.equal((comToolCalls[2] as {reasoning?: string}).reasoning, undefined);
	const tudo = historyForModel(messages, {includeReasoning: true});
	assert.equal((tudo[2] as {reasoning?: string}).reasoning, 'conferindo');
	// Pra retomar na tela, os blocos continuam lá.
	assert.deepEqual(reasoningBlocks(messages), [
		{messageIndex: 1, text: 'plano secreto'},
		{messageIndex: 2, text: 'conferindo'},
	]);

	const collector = new ReasoningCollector();
	collector.push('parte 1 ');
	collector.push('parte 2');
	assert.equal(collector.take(), 'parte 1 parte 2');
	assert.equal(collector.take(), '');
});

test('headless: parse da tarefa e das opções', () => {
	const parsed = parseRunArgs(['corrija', 'o', 'teste', '--model', 'm1', '--provider=deepseek', '--yes', '--json']);
	assert.equal(parsed.ok, true);
	if (parsed.ok) {
		assert.equal(parsed.options.task, 'corrija o teste');
		assert.equal(parsed.options.model, 'm1');
		assert.equal(parsed.options.provider, 'deepseek');
		assert.equal(parsed.options.yes, true);
		assert.equal(parsed.options.json, true);
	}
	const depoisDoSeparador = parseRunArgs(['--yes', '--', 'tarefa com --flag dentro']);
	assert.equal(depoisDoSeparador.ok && depoisDoSeparador.options.task, 'tarefa com --flag dentro');
	assert.equal(parseRunArgs([]).ok, false);
	assert.equal(parseRunArgs(['--model']).ok, false);
	assert.equal(parseRunArgs(['tarefa', '--desconhecida']).ok, false);
	assert.equal(parseRunArgs(['tarefa', '--mode', 'turbo']).ok, false);
});

function fakeExecutor(behavior: (context: Parameters<HeadlessExecutor>[0]) => Promise<string>): HeadlessExecutor {
	return async context => ({text: await behavior(context), usage: {input: 10, output: 5}, sessionId: 'sessao-fake', provider: 'fake', model: 'fake-1'});
}

test('headless: sucesso imprime só a resposta e sai 0', async () => {
	let out = '';
	let err = '';
	const code = await runHeadless(['diga oi'], {
		execute: fakeExecutor(async () => 'oi!'),
		stdout: text => { out += text; },
		stderr: text => { err += text; },
	});
	assert.equal(code, EXIT_OK);
	assert.equal(out, 'oi!\n');
	assert.equal(err, '');
});

test('headless: erro da tarefa sai 1, uso errado sai 2', async () => {
	let err = '';
	const codeErro = await runHeadless(['explode'], {
		execute: async () => { throw new Error('provedor caiu'); },
		stdout: () => undefined,
		stderr: text => { err += text; },
	});
	assert.equal(codeErro, EXIT_TASK_ERROR);
	assert.match(err, /provedor caiu/);

	let outUso = '';
	let errUso = '';
	const codeUso = await runHeadless(['--json'], {
		execute: fakeExecutor(async () => 'não devia rodar'),
		stdout: text => { outUso += text; },
		stderr: text => { errUso += text; },
	});
	assert.equal(codeUso, EXIT_USAGE);
	assert.equal((JSON.parse(outUso) as {ok: boolean}).ok, false);
	assert.match(errUso, /Falta a tarefa/);
});

test('headless: sem --yes aprovação é negada sem travar; com --yes bash continua negado', async () => {
	const pedeEscrita: HeadlessExecutor = fakeExecutor(async context => {
		const aprovado = await context.approve({name: 'write_file', summary: 'gravar a.txt'});
		return aprovado ? 'gravado' : 'não gravei';
	});
	let out = '';
	let err = '';
	const semYes = await runHeadless(['grave a.txt'], {
		execute: pedeEscrita,
		stdout: text => { out += text; },
		stderr: text => { err += text; },
	});
	assert.equal(semYes, EXIT_TASK_ERROR);
	assert.match(err, /negada\(s\) no modo headless/);
	assert.match(err, /sem --yes/);

	out = '';
	err = '';
	const comYes = await runHeadless(['grave a.txt', '--yes'], {
		execute: pedeEscrita,
		stdout: text => { out += text; },
		stderr: text => { err += text; },
	});
	assert.equal(comYes, EXIT_OK);
	assert.equal(out, 'gravado\n');

	// --yes nunca cobre bash, perigo nem fora da pasta (mesma regra da TUI).
	const pedeBash: HeadlessExecutor = fakeExecutor(async context => {
		const bash = await context.approve({name: 'bash', summary: '$ rm arquivo'});
		const fora = await context.approve({name: 'write_file', summary: 'gravar /fora.txt', foraDaPasta: true});
		return bash || fora ? 'rodou' : 'barrado';
	});
	out = '';
	err = '';
	const bashCode = await runHeadless(['apague tudo', '--yes'], {
		execute: pedeBash,
		stdout: text => { out += text; },
		stderr: text => { err += text; },
	});
	assert.equal(bashCode, EXIT_TASK_ERROR);
	assert.equal(out, 'barrado\n');
	assert.match(err, /bash nunca é aprovado automaticamente/);
	assert.match(err, /fora da pasta de trabalho nunca é aprovado/);
});

test('headless: --json imprime um objeto só, com uso e negações', async () => {
	let out = '';
	const code = await runHeadless(['diga oi', '--json', '--model', 'm9'], {
		execute: fakeExecutor(async () => 'oi json'),
		stdout: text => { out += text; },
		stderr: () => undefined,
	});
	assert.equal(code, EXIT_OK);
	const payload = JSON.parse(out) as Record<string, unknown>;
	assert.equal(payload['ok'], true);
	assert.equal(payload['text'], 'oi json');
	assert.equal(payload['model'], 'fake-1');
	assert.deepEqual(payload['usage'], {input: 10, output: 5});
	assert.deepEqual(payload['denied'], []);
	assert.equal(payload['sessionId'], 'sessao-fake');
});

test('checkpoint: arquivo grande demais é recusado com aviso, sem bloquear a escrita', () => {
	const warnings: string[] = [];
	const store = new CheckpointStore(freshSession(), {home, maxFileBytes: 10, onWarn: message => warnings.push(message)});
	const path = join(work, 'grande.txt');
	writeFileSync(path, 'x'.repeat(100), 'utf8');
	store.beginTurn({prompt: 'x'});
	const result = store.beforeWrite(path);
	assert.equal(result.ok, false);
	assert.equal(!result.ok && result.reason, 'grande');
	assert.match(warnings[0] ?? '', /passa do limite/);
	assert.equal(store.peekUndo()?.files, 0);
});
