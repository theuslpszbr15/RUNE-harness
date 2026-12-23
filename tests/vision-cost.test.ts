import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {SessionCost, costNote, estimateCost, formatCost, isFreeProvider, priceFor} from '../src/cost.ts';
import {
	MAX_IMAGE_BYTES,
	assertVision,
	attachmentPlaceholder,
	buildMultimodalContent,
	dataUriOf,
	describeAttachment,
	imageFromBase64,
	looksSecretPath,
	readImageFile,
	sniffImageMime,
	supportsVision,
	toAnthropicContent,
	toOpenAiContent,
	validateImage,
	visionFallbackMessage,
	visionSupport,
} from '../src/vision.ts';

const png = (extra = 32) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(extra, 1)]);
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);
const gif = () => Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(32, 3)]);
const webp = () => Buffer.concat([Buffer.from('RIFF', 'ascii'), Buffer.alloc(4), Buffer.from('WEBP', 'ascii'), Buffer.alloc(32, 4)]);
const exe = () => Buffer.concat([Buffer.from('MZ', 'ascii'), Buffer.alloc(64, 5)]);

// --- vision detection -------------------------------------------------------

test('visão: modelos conhecidos com imagem são aceitos', () => {
	for (const model of [
		'gpt-4o',
		'gpt-4o-mini-2024-07-18',
		'gpt-4.1',
		'openai/gpt-4o',
		'claude-sonnet-4-5',
		'claude-3-5-sonnet-20241022',
		'anthropic/claude-opus-4.1',
		'gemini-2.5-flash',
		'google/gemini-2.5-pro',
		'qwen2.5-vl-72b-instruct',
		'llama-3.2-11b-vision-instruct',
		'llava:13b',
		'deepseek-vl2',
	]) {
		assert.equal(supportsVision(model), true, model);
		assert.equal(visionSupport(model).source, 'model-name', model);
	}
});

test('visão: modelo só de texto e desconhecido não recebem imagem', () => {
	for (const model of ['deepseek-chat', 'gpt-3.5-turbo', 'gpt-4', 'gpt-4-0613', 'o1-mini', 'claude-2.1', 'llama-3.1-8b', 'text-embedding-3-small']) {
		assert.equal(supportsVision(model), false, model);
	}
	const unknown = visionSupport('modelo-misterioso-9000');
	assert.equal(unknown.supported, false);
	assert.equal(unknown.source, 'unknown');
	assert.match(unknown.reason, /Não sei se modelo-misterioso-9000 aceita imagens/);
	assert.match(visionFallbackMessage('deepseek-chat'), /BeaverNet grátis/);
	assert.throws(() => assertVision('deepseek-chat'), /só de texto/);
});

test('visão: flag explícita do registry vence a heurística nos dois sentidos', () => {
	assert.equal(supportsVision('modelo-misterioso-9000', {modelInfo: {id: 'x', vision: true}}), true);
	assert.equal(supportsVision('gpt-4o', {spec: {id: 'custom', vision: false}}), false);
	assert.equal(visionSupport('gpt-4o', {spec: {vision: false}}).source, 'registry');
});

// --- attachment validation --------------------------------------------------

test('anexo: png/jpeg/webp/gif válidos viram attachment com base64', () => {
	const cases: Array<[string, Buffer, string]> = [
		['foto.png', png(), 'image/png'],
		['foto.jpg', jpeg(), 'image/jpeg'],
		['foto.webp', webp(), 'image/webp'],
		['anim.gif', gif(), 'image/gif'],
	];
	for (const [name, data, mime] of cases) {
		const attachment = validateImage({name, mime, data});
		assert.equal(attachment.mime, mime);
		assert.equal(attachment.name, name);
		assert.equal(attachment.bytes, data.length);
		assert.equal(Buffer.from(attachment.base64, 'base64').equals(data), true);
		assert.equal(sniffImageMime(data), mime);
	}
	assert.match(describeAttachment(validateImage({name: 'foto.png', data: png()})), /^foto\.png · PNG · /);
	assert.match(dataUriOf(validateImage({name: 'foto.png', data: png()})), /^data:image\/png;base64,/);
});

test('anexo: svg, executável disfarçado e mime mentiroso são rejeitados', () => {
	assert.throws(() => validateImage({name: 'desenho.svg', mime: 'image/svg+xml', data: Buffer.from('<svg onload="x"/>')}), /SVG não é aceito/);
	assert.throws(() => validateImage({name: 'foto.png', mime: 'image/png', data: exe()}), /não é uma imagem/);
	assert.throws(() => validateImage({name: 'foto.png', mime: 'image/jpeg', data: png()}), /declarado como image\/jpeg/);
	assert.throws(() => validateImage({name: 'foto.jpg', data: png()}), /termina em \.jpg/);
	assert.throws(() => validateImage({name: 'programa.exe', data: exe()}), /Extensão não aceita/);
	assert.throws(() => validateImage({name: 'vazia.png', data: Buffer.alloc(0)}), /vazia/);
});

test('anexo: acima de 5MB é rejeitado com o tamanho na mensagem', () => {
	const big = png(MAX_IMAGE_BYTES);
	assert.throws(() => validateImage({name: 'grande.png', data: big}), /grande demais: 5,0 MB \(limite de 5,0 MB\)/);
	const bigBase64 = Buffer.alloc(MAX_IMAGE_BYTES + 1024, 1).toString('base64');
	assert.throws(() => imageFromBase64({name: 'grande.png', mime: 'image/png', base64: bigBase64}), /grande demais/);
});

test('anexo: segredo nunca entra, nem renomeado pra .png', () => {
	for (const name of ['.env', '.env.png', 'meu-token.png', 'credentials.png', 'id_rsa.png', 'chave.pem']) {
		assert.equal(looksSecretPath(name), true, name);
		assert.throws(() => validateImage({name, data: png()}), /segredo|Extensão/, name);
	}
	assert.equal(looksSecretPath('secretaria.png'), false);
	assert.equal(looksSecretPath('print-da-tela.png'), false);
	assert.throws(() => imageFromBase64({name: '.env.png', base64: png().toString('base64')}), /segredo/);
});

test('anexo: base64 de upload web (com ou sem data URI) é validado igual', () => {
	const raw = png().toString('base64');
	assert.equal(imageFromBase64({name: 'colada.png', mime: 'image/png', base64: raw}).mime, 'image/png');
	assert.equal(imageFromBase64({base64: `data:image/png;base64,${raw}`}).name, 'imagem.png');
	assert.throws(() => imageFromBase64({name: 'x.png', base64: '!!!não-é-base64!!!'}), /corrompida/);
	assert.throws(() => imageFromBase64({name: 'x.png', mime: 'image/png', base64: exe().toString('base64')}), /não é uma imagem/);
});

test('anexo: readImageFile lê do disco e barra segredo, symlink e fora da pasta', () => {
	const dir = mkdtempSync(join(tmpdir(), 'rune-vision-'));
	try {
		writeFileSync(join(dir, 'foto.png'), png());
		writeFileSync(join(dir, '.env.png'), png());
		writeFileSync(join(dir, 'disfarce.png'), exe());
		assert.equal(readImageFile(join(dir, 'foto.png')).mime, 'image/png');
		assert.equal(readImageFile('foto.png', {root: dir}).name, 'foto.png');
		assert.throws(() => readImageFile(join(dir, '.env.png')), /segredo/);
		assert.throws(() => readImageFile(join(dir, 'disfarce.png')), /não é uma imagem/);
		assert.throws(() => readImageFile(join(dir, 'nao-existe.png')), /Não achei/);
		assert.throws(() => readImageFile(join(dir, 'foto.png'), {root: join(dir, 'outra')}), /fora da pasta/);
		try {
			symlinkSync(join(dir, '.env.png'), join(dir, 'atalho.png'));
			assert.throws(() => readImageFile(join(dir, 'atalho.png')), /segredo/);
		} catch (error) {
			// Symlink creation can be denied (Windows without privilege); the
			// direct secret checks above already cover the refusal path.
			if ((error as NodeJS.ErrnoException).code !== 'EPERM' && (error as NodeJS.ErrnoException).code !== 'EACCES') throw error;
		}
	} finally {
		rmSync(dir, {recursive: true, force: true, maxRetries: 20, retryDelay: 50});
	}
});

// --- multimodal conversion ----------------------------------------------------

test('conversão OpenAI: texto + image_url com data URI', () => {
	const attachment = validateImage({name: 'foto.png', data: png()});
	const parts = toOpenAiContent('o que tem aqui?', [attachment]);
	assert.equal(parts.length, 2);
	assert.deepEqual(parts[0], {type: 'text', text: 'o que tem aqui?'});
	const image = parts[1];
	assert.equal(image?.type, 'image_url');
	if (image?.type === 'image_url') {
		assert.match(image.image_url.url, /^data:image\/png;base64,/);
		assert.equal(image.image_url.detail, undefined);
	}
	const detailed = toOpenAiContent('', [attachment], {detail: 'low'});
	assert.equal(detailed.length, 1); // image-only: no empty text part
	assert.throws(() => toOpenAiContent('   ', []), /Mensagem vazia/);
});

test('conversão Anthropic: bloco image com source base64, sem data URI', () => {
	const attachment = validateImage({name: 'foto.jpg', data: jpeg()});
	const blocks = toAnthropicContent('descreve', [attachment]);
	assert.deepEqual(blocks[0], {type: 'text', text: 'descreve'});
	assert.deepEqual(blocks[1], {type: 'image', source: {type: 'base64', media_type: 'image/jpeg', data: attachment.base64}});
	assert.equal(buildMultimodalContent('oi', [attachment], 'anthropic')[1]?.type, 'image');
	assert.equal(buildMultimodalContent('oi', [attachment], 'copilot')[1]?.type, 'image_url');
	assert.equal(attachmentPlaceholder([attachment]), '[imagem anexada: foto.jpg]');
});

// --- cost ---------------------------------------------------------------------

test('custo: modelo pago conhecido usa a tabela (entrada e saída separadas)', () => {
	// gpt-4o: US$ 2,50/10 por 1M -> 100k in + 10k out = 0,25 + 0,10
	const estimate = estimateCost('gpt-4o', 'openai', {input: 100_000, output: 10_000});
	assert.ok(estimate);
	assert.equal(estimate.free, false);
	assert.ok(Math.abs(estimate.usd - 0.35) < 1e-9);
	assert.match(estimate.label, /^≈ US\$\s0,35$/);
	// mini must not fall into the gpt-4o price, dated and prefixed ids still match
	assert.equal(priceFor('gpt-4o-mini-2024-07-18')?.matched, 'gpt-4o-mini');
	assert.equal(priceFor('openai/gpt-4.1')?.inputPerMillion, 2);
	assert.equal(priceFor('claude-sonnet-4-5-20250929')?.matched, 'claude sonnet');
	assert.equal(priceFor('claude-3-5-haiku-20241022')?.outputPerMillion, 4);
	assert.equal(priceFor('deepseek-chat')?.inputPerMillion, 0.27);
	assert.equal(priceFor('gemini-2.5-flash-lite')?.matched, 'gemini-2.5-flash-lite');
});

test('custo: provedor grátis e modelo :free são zero explícito', () => {
	for (const provider of ['beavernet', 'inferaft', 'munito', 'orcarouter', 'vaaya', 'ollama', 'lmstudio']) {
		const estimate = estimateCost('blue/DeepSeek-V4.1-Flash', provider, {input: 500_000, output: 50_000});
		assert.deepEqual(estimate, {usd: 0, label: 'grátis', free: true}, provider);
	}
	assert.equal(estimateCost('deepseek/deepseek-v4.1-flash:free', 'openrouter', {input: 1, output: 1})?.free, true);
	assert.equal(isFreeProvider('custom-xyz', 'm', {spec: {id: 'custom-xyz', freeNote: 'grátis'}}), true);
	assert.match(costNote('m', 'beavernet') ?? '', /custo zero/);
});

test('custo: desconhecido e Copilot retornam null, nunca um número inventado', () => {
	assert.equal(estimateCost('modelo-misterioso-9000', 'openai', {input: 1000, output: 1000}), null);
	assert.equal(estimateCost('deepseek-v4.1-flash', 'deepseek', {input: 1000, output: 1000}), null);
	assert.equal(estimateCost('gpt-4.1', 'copilot', {input: 1000, output: 1000}), null);
	assert.equal(priceFor('gpt-4o:free'), null);
	assert.match(costNote('gpt-4.1', 'copilot') ?? '', /assinatura/);
	assert.match(costNote('modelo-misterioso-9000', 'openai') ?? '', /Sem preço conhecido/);
});

test('custo: formatação pt-BR, com centavo fracionado visível', () => {
	assert.match(formatCost(0), /^US\$\s0,00$/);
	assert.match(formatCost(1.5), /^US\$\s1,50$/);
	assert.match(formatCost(0.00123), /^US\$\s0,0012$/);
	assert.match(formatCost(Number.NaN), /^US\$\s0,00$/);
	const tiny = estimateCost('gpt-4o-mini', 'openai', {input: 1000, output: 0});
	assert.match(tiny?.label ?? '', /^≈ US\$\s0,0002$/); // 1000 * 0,15/1M = 0,00015 -> 0,0002
});

test('custo: SessionCost acumula, conta grátis/desconhecido e rotula em pt-BR', () => {
	const session = new SessionCost();
	assert.equal(session.label(), 'sem custo ainda');
	session.add('blue/DeepSeek-V4.1-Flash', 'beavernet', {input: 10_000, output: 1_000});
	assert.equal(session.label(), 'grátis até aqui');
	session.add('gpt-4o', 'openai', {input: 100_000, output: 10_000}); // 0,35
	session.add('gpt-4o-mini', 'openai', {input: 100_000, output: 10_000}); // 0,015 + 0,006
	assert.ok(Math.abs(session.totalUsd - 0.371) < 1e-9);
	assert.match(session.label(), /^≈ US\$\s0,37 na conversa$/);
	session.add('modelo-misterioso-9000', 'openai', {input: 1, output: 1});
	assert.equal(session.unknownCalls, 1);
	assert.match(session.label(), /\+ 1 chamada\(s\) sem preço conhecido/);
	assert.deepEqual(
		{...session.snapshot(), usd: undefined, label: undefined},
		{usd: undefined, calls: 4, knownCalls: 2, freeCalls: 1, unknownCalls: 1, label: undefined},
	);
	session.reset();
	assert.equal(session.calls, 0);
	assert.equal(session.totalUsd, 0);
});
