import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {loadMcpConfig, McpManager, mcpToolName, renderMcpStatus} from '../src/mcp.js';
import {runSubagent, subagentTool} from '../src/subagent.js';
import {TodoList, todoTool} from '../src/todo.js';

const FAKE_SERVER = `
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
	buffer += chunk;
	let index;
	while ((index = buffer.indexOf('\\n')) >= 0) {
		const line = buffer.slice(0, index).trim();
		buffer = buffer.slice(index + 1);
		if (!line) continue;
		const msg = JSON.parse(line);
		if (msg.method === 'notifications/initialized' || msg.method === 'notifications/cancelled') continue;
		const reply = result => process.stdout.write(JSON.stringify({jsonrpc: '2.0', id: msg.id, result}) + '\\n');
		if (msg.method === 'initialize') {
			reply({protocolVersion: msg.params.protocolVersion, capabilities: {}, serverInfo: {name: 'fake', version: '1'}});
		} else if (msg.method === 'tools/list') {
			reply({tools: [
				{name: 'eco', description: 'Repete o texto', inputSchema: {type: 'object', properties: {texto: {type: 'string'}}, required: ['texto']}},
				{name: 'lento', description: 'Demora', inputSchema: {type: 'object', properties: {}}},
				{name: 'falha', description: 'Devolve isError', inputSchema: {type: 'object', properties: {}}},
				{name: 'erro_rpc', description: 'Devolve erro JSON-RPC', inputSchema: {type: 'object', properties: {}}},
				{name: 'morrer', description: 'Encerra o processo', inputSchema: {type: 'object', properties: {}}},
			]});
		} else if (msg.method === 'tools/call') {
			const {name, arguments: args} = msg.params;
			if (name === 'eco') reply({content: [{type: 'text', text: 'eco:' + args.texto}]});
			else if (name === 'lento') setTimeout(() => reply({content: [{type: 'text', text: 'tarde'}]}), 5000);
			else if (name === 'falha') reply({isError: true, content: [{type: 'text', text: 'quebrou por dentro'}]});
			else if (name === 'erro_rpc') process.stdout.write(JSON.stringify({jsonrpc: '2.0', id: msg.id, error: {code: -32000, message: 'falha rpc'}}) + '\\n');
			else if (name === 'morrer') process.exit(3);
		}
	}
});
`;

function tempDir(): string {
	return mkdtempSync(join(tmpdir(), 'rune-mcp-todo-'));
}

function fakeManager(dir: string, timeoutMs = 5000): McpManager {
	const script = join(dir, 'fake-server.mjs');
	writeFileSync(script, FAKE_SERVER);
	return new McpManager(
		{servers: {fake: {command: process.execPath, args: [script], env: {SEGREDO_TESTE: 'valor-que-nao-pode-vazar'}}}},
		{configPath: join(dir, 'mcp.json'), timeoutMs, shutdownGraceMs: 600},
	);
}

test('MCP: conecta, lista e chama ferramenta com nome prefixado e aprovação obrigatória', async () => {
	const dir = tempDir();
	const manager = fakeManager(dir);
	try {
		const statuses = await manager.connectAll();
		assert.equal(statuses[0]?.connected, true);
		assert.equal(statuses[0]?.toolCount, 5);
		assert.equal(mcpToolName('meu servidor', 'ler/arquivo'), 'mcp__meu_servidor__ler_arquivo');

		const tools = manager.tools();
		const eco = tools.find(tool => tool.name === 'mcp__fake__eco');
		assert.ok(eco);
		assert.equal(eco.mutating, true);
		assert.equal(eco.precisaAprovar?.({texto: 'oi'}), true);
		assert.match(eco.summarize({texto: 'oi'}), /MCP fake\/eco/);
		assert.equal(await eco.run({texto: 'oi'}, dir, new AbortController().signal), 'eco:oi');
		assert.equal(await manager.callTool('mcp__fake__eco', {texto: 'de novo'}), 'eco:de novo');
		assert.match(renderMcpStatus(manager), /fake .*conectado, 5 ferramentas/);
		assert.doesNotMatch(renderMcpStatus(manager), /valor-que-nao-pode-vazar/);
	} finally {
		await manager.closeAll();
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('MCP: servidor desligado não conecta e disable/enable persistem no mcp.json', async () => {
	const dir = tempDir();
	const script = join(dir, 'fake-server.mjs');
	writeFileSync(script, FAKE_SERVER);
	const configPath = join(dir, 'mcp.json');
	writeFileSync(configPath, JSON.stringify({servers: {fake: {command: process.execPath, args: [script], disabled: true}}}));
	const manager = new McpManager(undefined, {configPath, shutdownGraceMs: 600});
	try {
		const statuses = await manager.connectAll();
		assert.deepEqual(statuses.map(s => [s.disabled, s.connected, s.toolCount]), [[true, false, 0]]);
		assert.equal(manager.tools().length, 0);
		await assert.rejects(manager.connect('fake'), /desligado/);

		manager.enable('fake');
		assert.equal(loadMcpConfig(configPath).servers['fake']?.disabled, undefined);
		await manager.connect('fake');
		assert.equal(manager.listServers()[0]?.connected, true);

		await manager.disable('fake');
		assert.equal(manager.listServers()[0]?.connected, false);
		assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).servers.fake.disabled, true);
		await assert.rejects(manager.disable('nao-existe'), /não existe/);
	} finally {
		await manager.closeAll();
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('MCP: timeout, isError e erro JSON-RPC viram erros claros em pt-BR', async () => {
	const dir = tempDir();
	const manager = fakeManager(dir, 1500); // handshake needs room under parallel load; 'lento' takes 5s
	try {
		await manager.connectAll();
		await assert.rejects(manager.callTool('mcp__fake__lento', {}), /demorou mais de/);
		await assert.rejects(manager.callTool('mcp__fake__falha', {}), /devolveu erro: quebrou por dentro/);
		await assert.rejects(manager.callTool('mcp__fake__erro_rpc', {}), /devolveu erro: falha rpc/);
		await assert.rejects(manager.callTool('mcp__fake__nada', {}), /desconhecida ou servidor desligado/);
		// The server survived all of that.
		assert.equal(await manager.callTool('mcp__fake__eco', {texto: 'vivo'}), 'eco:vivo');
	} finally {
		await manager.closeAll();
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('MCP: servidor que morre ou não inicia não derruba o manager', async () => {
	const dir = tempDir();
	const manager = fakeManager(dir);
	const broken = new McpManager(
		{servers: {quebrado: {command: 'rune-comando-que-nao-existe-xyz'}}},
		{configPath: join(dir, 'mcp.json'), timeoutMs: 2000, shutdownGraceMs: 600},
	);
	try {
		const statuses = await broken.connectAll(); // resolves, does not throw
		assert.equal(statuses[0]?.connected, false);
		assert.match(statuses[0]?.error ?? '', /não iniciou|encerrou|Falha/);

		await manager.connectAll();
		await assert.rejects(manager.callTool('mcp__fake__morrer', {}), /encerrou \(código 3\)/);
		assert.equal(manager.listServers()[0]?.connected, false);
		assert.equal(manager.tools().length, 0);
		await assert.rejects(manager.callTool('mcp__fake__eco', {texto: 'oi'}), /desconhecida ou servidor desligado/);
	} finally {
		await manager.closeAll();
		await broken.closeAll();
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('MCP: config ausente é vazia e config inválida é erro claro sem travar o manager', () => {
	const dir = tempDir();
	try {
		assert.deepEqual(loadMcpConfig(join(dir, 'nada.json')), {servers: {}});
		const bad = join(dir, 'mcp.json');
		writeFileSync(bad, '{quebrado');
		assert.throws(() => loadMcpConfig(bad), /JSON inválido/);
		const manager = new McpManager(undefined, {configPath: bad});
		assert.match(manager.loadError ?? '', /JSON inválido/);
		assert.match(renderMcpStatus(manager), /JSON inválido/);
		writeFileSync(bad, JSON.stringify({servers: {sem: {args: []}}}));
		assert.throws(() => loadMcpConfig(bad), /"sem" sem "command"/);
	} finally {
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('todo: CRUD, um in_progress por vez, render e persistência', async () => {
	const dir = tempDir();
	try {
		const file = join(dir, 'sessao', 'todo.json');
		const todo = new TodoList(file);
		assert.equal(todo.render(), 'Nenhuma tarefa na lista.');
		const first = todo.add('  ler o código  ');
		const second = todo.add('rodar testes', 'in_progress');
		assert.equal(first.text, 'ler o código');
		todo.update(first.id, {status: 'in_progress'});
		assert.equal(todo.list().find(item => item.id === second.id)?.status, 'pending');
		todo.update(first.id, {status: 'completed', text: 'código lido'});
		assert.match(todo.render(), /Tarefas \(1\/2 concluídas\)/);
		assert.match(todo.render(), /- \[x\] t1: código lido/);
		assert.deepEqual(todo.counts(), {pending: 1, in_progress: 0, completed: 1});
		assert.throws(() => todo.add('   '), /precisa de um texto/);
		assert.throws(() => todo.update('t99', {status: 'completed'}), /não encontrada/);

		const reloaded = new TodoList(file);
		assert.equal(reloaded.list().length, 2);
		assert.equal(reloaded.add('terceira').id, 't3');
		assert.equal(reloaded.clear(true), 1);
		assert.equal(reloaded.list().length, 2);
		assert.equal(reloaded.remove(second.id), true);
		assert.equal(reloaded.clear(), 1);
		assert.equal(new TodoList(file).list().length, 0);

		const tool = todoTool(todo);
		assert.equal(tool.mutating, false);
		assert.equal(tool.precisaAprovar?.({}), false);
		const out = await tool.run({action: 'add', text: 'via ferramenta'}, dir, new AbortController().signal);
		assert.match(out, /via ferramenta/);
		await assert.rejects(tool.run({action: 'explodir'}, dir, new AbortController().signal), /desconhecida/);
	} finally {
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

test('subagente: sucesso com aprovação delegada ao pai e resumo cortado', async () => {
	const asks: string[] = [];
	const result = await runSubagent({
		task: 'pesquisar X',
		maxResultChars: 10,
		approve: async request => {
			asks.push(`${request.name}:${request.summary}`);
			return true;
		},
		execute: async context => {
			assert.equal(context.depth, 1);
			assert.equal(await context.approve({name: 'bash', summary: '$ ls'}), true);
			return 'resultado bem longo do subagente';
		},
	});
	assert.equal(result.ok, true);
	assert.match(result.text, /^resultado /);
	assert.match(result.text, /resumo cortado/);
	assert.deepEqual(asks, ['bash:[subagente] $ ls']);

	// Without a parent approval callback, everything is denied.
	const denied = await runSubagent({
		task: 'tentar algo',
		execute: async context => String(await context.approve({name: 'bash', summary: '$ rm'})),
	});
	assert.equal(denied.text, 'false');
});

test('subagente: erro do executor, profundidade máxima e timeout', async () => {
	const failed = await runSubagent({
		task: 'quebrar',
		execute: async () => {
			throw new Error('boom');
		},
	});
	assert.equal(failed.ok, false);
	assert.match(failed.text, /O subagente falhou: boom/);

	const nested = await runSubagent({
		task: 'criar outro',
		execute: async context => {
			const inner = await context.runSubagent('neto', async () => 'nunca');
			return `${inner.ok}:${inner.text}`;
		},
	});
	assert.equal(nested.ok, true);
	assert.match(nested.text, /^false:Um subagente não pode criar outro subagente/);

	const direct = await runSubagent({task: 'já sou subagente', depth: 1, execute: async () => 'nunca'});
	assert.equal(direct.ok, false);
	assert.match(direct.text, /profundidade máxima 1/);

	const slow = await runSubagent({
		task: 'demorar',
		timeoutMs: 50,
		execute: context => new Promise<string>(resolvePromise => {
			const timer = setTimeout(() => resolvePromise('tarde'), 5000);
			context.signal.addEventListener('abort', () => clearTimeout(timer), {once: true});
		}),
	});
	assert.equal(slow.ok, false);
	assert.equal(slow.timedOut, true);
	assert.match(slow.text, /passou de/);
});

test('subagente: ferramenta mutating sem aprovação de spawn, erro vira texto', async () => {
	const tool = subagentTool({
		execute: async context => `feito: ${context.task}`,
		getApprove: () => async () => true,
	});
	assert.equal(tool.name, 'subagent');
	assert.equal(tool.mutating, true);
	assert.equal(tool.precisaAprovar?.({task: 'x'}), false);
	assert.equal(await tool.run({task: 'resumir'}, '.', new AbortController().signal), 'feito: resumir');

	const broken = subagentTool({
		execute: async () => {
			throw new Error('sem rede');
		},
	});
	assert.match(await broken.run({task: 'x'}, '.', new AbortController().signal), /^Erro: O subagente falhou: sem rede/);
});
