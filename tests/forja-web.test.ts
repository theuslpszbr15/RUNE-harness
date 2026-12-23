import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {PAGE_HTML} from '../src/webpage.js';
import {ehPastaHome} from '../src/workdir.js';
import {startWebUi} from '../src/webui.js';

process.env['RUNE_HOME'] = mkdtempSync(join(tmpdir(), 'rune-forja-home-'));
process.env['RUNE_NO_UPDATE_CHECK'] = '1';

const auth = {'x-rune-token': 'token-de-teste', 'content-type': 'application/json'};

/** Pull a top-level `var NAME=...;` regex literal out of the page and eval it. */
function pageRegex(name: string): RegExp {
	const start = PAGE_HTML.indexOf(`var ${name}=`);
	assert.ok(start >= 0, `${name} sumiu da página`);
	const literal = PAGE_HTML.slice(start + `var ${name}=`.length, PAGE_HTML.indexOf(';', start));
	return new Function(`return ${literal}`)() as RegExp;
}

test('forja web: arrastar arquivo anexa imagem/texto e recusa segredo e binário', () => {
	assert.match(PAGE_HTML, /Solta pra anexar/);
	assert.match(PAGE_HTML, /addEventListener\('drop'/);
	assert.match(PAGE_HTML, /addEventListener\('dragover',function\(e\)\{e\.preventDefault\(\)\}\)/);
	assert.match(PAGE_HTML, /handleDropFiles/);
	assert.match(PAGE_HTML, /200\*1024/);
	assert.match(PAGE_HTML, /nome de arquivo de segredo/);
	assert.match(PAGE_HTML, /parece binário/);
	const secret = pageRegex('SECRET_NAME');
	for (const name of ['.env', '.env.local', 'cert.pem', 'chave.key', 'id_rsa', 'id_rsa.pub', 'credentials.json']) {
		assert.ok(secret.test(name), `${name} devia ser recusado`);
	}
	for (const name of ['src.ts', 'env.ts', 'notas.md']) assert.ok(!secret.test(name), `${name} não é segredo`);
	const text = pageRegex('TEXT_EXT');
	for (const name of ['a.ts', 'a.md', 'a.json', 'a.py']) assert.ok(text.test(name), name);
	for (const name of ['a.exe', 'a.png', 'a.zip']) assert.ok(!text.test(name), name);
});

test('forja web: Ctrl+B recolhe a sidebar no desktop e lembra', () => {
	assert.match(PAGE_HTML, /toLowerCase\(\)==='b'&&window\.innerWidth>1024/);
	assert.match(PAGE_HTML, /rune-side-hidden/);
	assert.match(PAGE_HTML, /\.app\.sidehidden \.side\{display:none\}/);
	// Mobile drawer survives the collapsed state.
	assert.match(PAGE_HTML, /@media \(max-width:1024px\)\{\s*\.app,\.app\.sidehidden\{grid-template-columns:minmax\(0,1fr\)\}\s*\.app\.sidehidden \.side\{display:flex\}/);
});

test('forja web: painel direito com abas Arquivos/Tarefas/Memória, Esc fecha', () => {
	assert.match(PAGE_HTML, /id="panelbtn"/);
	assert.match(PAGE_HTML, /data-tab="arquivos"/);
	assert.match(PAGE_HTML, /data-tab="tarefas"/);
	assert.match(PAGE_HTML, /data-tab="memoria"/);
	assert.match(PAGE_HTML, /\/api\/todo\?sessionId=/);
	assert.match(PAGE_HTML, /\/api\/memory/);
	assert.match(PAGE_HTML, /Nenhum arquivo alterado nesta conversa ainda/);
	assert.match(PAGE_HTML, /Nenhuma tarefa nesta conversa ainda/);
	assert.match(PAGE_HTML, /Ainda não guardei nada/);
	assert.match(PAGE_HTML, /else if\(panelOpen\(\)\)setPanel\(false\)/);
	// Narrow screens: overlay, never squeezes the conversation.
	assert.match(PAGE_HTML, /@media \(max-width:1280px\)\{\s*\.panel\{position:fixed/);
});

test('forja web: tela vazia com 3 cards, atalhos e aviso sem provedor', () => {
	assert.match(PAGE_HTML, /class="cards"/);
	assert.match(PAGE_HTML, /Explicar o projeto/);
	assert.match(PAGE_HTML, /Rodar os testes/);
	assert.match(PAGE_HTML, /Criar AGENTS\.md/);
	assert.doesNotMatch(PAGE_HTML, /class="sugs"/);
	assert.match(PAGE_HTML, /Ctrl\+K<\/b> comandos · arraste arquivos pra janela · cole um print com <b>Ctrl\+V<\/b>/);
	assert.match(PAGE_HTML, /Falta conectar um modelo/);
	assert.match(PAGE_HTML, /refreshEmptyCards/);
});

test('forja web: chip de pasta + modo, editar mensagem, aviso home, barra de alterados', () => {
	assert.match(PAGE_HTML, /id="cwdchip"/);
	assert.match(PAGE_HTML, /id="modechip"/);
	assert.match(PAGE_HTML, /\/api\/session\/cwd/);
	assert.match(PAGE_HTML, /trocarPasta/);
	// User bubble: Copiar / Editar, honest about history.
	assert.match(PAGE_HTML, /userwrap/);
	assert.match(PAGE_HTML, /o histórico não é apagado/);
	assert.match(PAGE_HTML, /Texto de volta no campo/);
	// Home warning with the swap action.
	assert.match(PAGE_HTML, /Tu tá na tua pasta de usuário — troca pra pasta do projeto pra ele não mexer no resto/);
	assert.match(PAGE_HTML, /id="homewarnbtn"/);
	// Changed-files bar: real count, undo, dismiss, no invented +/- stats.
	assert.match(PAGE_HTML, /id="changedbar"/);
	assert.match(PAGE_HTML, /arquivos alterados'\)\+' na última resposta/);
	assert.match(PAGE_HTML, /noteChanged/);
	assert.match(PAGE_HTML, /changedPathFrom/);
	assert.doesNotMatch(PAGE_HTML, /changedtext[^\n]*\+.*−/);
});

test('forja web: ehPastaHome só marca a home exata', () => {
	assert.equal(ehPastaHome(homedir()), true);
	assert.equal(ehPastaHome(join(homedir(), 'projeto')), false);
	assert.equal(ehPastaHome(''), false);
	assert.equal(ehPastaHome(undefined), false);
});

test('forja web: /api/state expõe cwdIsHome do servidor e das sessões', async () => {
	const ui = await startWebUi({cwd: homedir(), token: 'token-de-teste', checkUpdateImpl: async () => null});
	try {
		const base = ui.url.split('/?')[0] ?? '';
		const state = (await (await fetch(`${base}/api/state`, {headers: auth})).json()) as {
			cwdIsHome?: boolean;
			sessions: {cwdIsHome?: boolean}[];
		};
		assert.equal(state.cwdIsHome, true);
		assert.ok(Array.isArray(state.sessions));
	} finally {
		await ui.close();
	}
	const proj = mkdtempSync(join(tmpdir(), 'rune-forja-proj-'));
	const ui2 = await startWebUi({cwd: proj, token: 'token-de-teste', checkUpdateImpl: async () => null});
	try {
		const base = ui2.url.split('/?')[0] ?? '';
		const state = (await (await fetch(`${base}/api/state`, {headers: auth})).json()) as {cwdIsHome?: boolean};
		assert.equal(state.cwdIsHome, false);
	} finally {
		await ui2.close();
	}
});
