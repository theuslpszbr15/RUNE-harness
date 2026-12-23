import {readFileSync, realpathSync, statSync} from 'node:fs';
import {basename, extname} from 'node:path';
import {arquivoSensivel, inside} from './tools.js';
import type {ModelInfo} from './types.js';

/**
 * Image attachments and vision detection. Nothing here guesses in the user's
 * favour: an unknown model is treated as text-only, and an attachment is only
 * accepted when its magic bytes prove it is really a PNG/JPEG/WebP/GIF.
 */

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

/** A validated image, ready to travel in a message. Base64 only: the data URI is derived. */
export type ImageAttachment = {
	name: string;
	mime: ImageMime;
	bytes: number;
	base64: string;
};

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES_PER_MESSAGE = 8;

const MIME_BY_EXT: Record<string, ImageMime> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
};

/** Path segments that must never be attached, whatever the file name claims. */
const SECRET_SEGMENTS = new Set(['.ssh', '.aws', '.gnupg', '.rune', '.env']);
const SECRET_NAME_PARTS = new Set(['env', 'secret', 'secrets', 'segredo', 'token', 'password', 'senha', 'credential', 'credentials', 'credencial', 'credenciais', 'apikey']);

/** True when the name or any folder above it looks like a secret (.env, keys, ~/.ssh...). */
export function looksSecretPath(path: string): boolean {
	if (arquivoSensivel(path)) return true;
	const segments = path.replace(/\\/g, '/').toLowerCase().split('/').filter(Boolean);
	if (segments.some(segment => SECRET_SEGMENTS.has(segment))) return true;
	const name = segments[segments.length - 1] ?? '';
	// "meu-token.png" / ".env.png" yes; "secretaria.png" no (whole part only).
	return name.split(/[._-]+/).some(part => SECRET_NAME_PARTS.has(part));
}

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
	return signature.every((value, index) => bytes[offset + index] === value);
}

function asciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
	return [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
}

/** The real format from the file header, or undefined when it is none of the accepted ones. */
export function sniffImageMime(bytes: Uint8Array): ImageMime | undefined {
	if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
	if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
	if (asciiAt(bytes, 0, 'GIF87a') || asciiAt(bytes, 0, 'GIF89a')) return 'image/gif';
	if (asciiAt(bytes, 0, 'RIFF') && asciiAt(bytes, 8, 'WEBP')) return 'image/webp';
	return undefined;
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('pt-BR', {maximumFractionDigits: 0})} KB`;
	return `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', {minimumFractionDigits: 1, maximumFractionDigits: 1})} MB`;
}

/** One-line label for an attachment chip: "foto.png · PNG · 1,2 MB". */
export function describeAttachment(attachment: ImageAttachment): string {
	return `${attachment.name} · ${attachment.mime.replace('image/', '').toUpperCase()} · ${formatBytes(attachment.bytes)}`;
}

function cleanName(name: string | undefined, mime: ImageMime): string {
	const base = basename((name ?? '').replace(/\\/g, '/')).trim();
	if (base) return base;
	return `imagem.${mime === 'image/jpeg' ? 'jpg' : mime.replace('image/', '')}`;
}

/**
 * Validates raw bytes as an image attachment. The declared mime and the file
 * extension are checked against the magic bytes, so an SVG, an executable or
 * a secret renamed to ".png" is rejected instead of sent to the provider.
 */
export function validateImage(input: {name?: string; mime?: string; data: Uint8Array}): ImageAttachment {
	const {data} = input;
	const name = input.name ?? '';
	if (name && looksSecretPath(name)) {
		throw new Error(`"${basename(name)}" parece arquivo de segredo e nunca é anexado. Se é uma imagem mesmo, renomeie e tente de novo.`);
	}
	if (data.length === 0) throw new Error('A imagem está vazia (0 bytes).');
	if (data.length > MAX_IMAGE_BYTES) {
		throw new Error(`Imagem grande demais: ${formatBytes(data.length)} (limite de ${formatBytes(MAX_IMAGE_BYTES)}). Reduza ou comprima antes de anexar.`);
	}

	const declared = input.mime?.split(';')[0]?.trim().toLowerCase().replace('image/jpg', 'image/jpeg');
	if (declared === 'image/svg+xml') throw new Error('SVG não é aceito como anexo (pode carregar script). Converta pra PNG e tente de novo.');
	if (declared && !(Object.values(MIME_BY_EXT) as string[]).includes(declared)) {
		throw new Error(`Tipo não aceito: ${declared}. Anexe PNG, JPEG, WebP ou GIF.`);
	}

	const ext = extname(name).toLowerCase();
	if (ext === '.svg') throw new Error('SVG não é aceito como anexo (pode carregar script). Converta pra PNG e tente de novo.');
	if (ext && !(ext in MIME_BY_EXT)) {
		throw new Error(`Extensão não aceita: ${ext}. Anexe PNG, JPEG, WebP ou GIF.`);
	}

	const sniffed = sniffImageMime(data);
	if (!sniffed) {
		throw new Error('Isso não é uma imagem PNG, JPEG, WebP ou GIF de verdade (o conteúdo não bate com o nome). Nada foi anexado.');
	}
	if (declared && declared !== sniffed) {
		throw new Error(`O conteúdo é ${sniffed}, mas foi declarado como ${declared}. Nada foi anexado.`);
	}
	if (ext && MIME_BY_EXT[ext] !== sniffed) {
		throw new Error(`O conteúdo é ${sniffed}, mas o nome termina em ${ext}. Renomeie pro formato certo e tente de novo.`);
	}

	return {name: cleanName(name, sniffed), mime: sniffed, bytes: data.length, base64: Buffer.from(data).toString('base64')};
}

/** Same validation for an upload that arrives as base64 (web UI file picker / paste). */
export function imageFromBase64(input: {name?: string; mime?: string; base64: string}): ImageAttachment {
	const raw = input.base64.replace(/^data:[^;,]+;base64,/, '').replace(/\s+/g, '');
	if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) throw new Error('A imagem chegou corrompida (base64 inválido). Tente anexar de novo.');
	// Reject by encoded size first, so a huge payload is never decoded into memory.
	if (raw.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) {
		throw new Error(`Imagem grande demais (limite de ${formatBytes(MAX_IMAGE_BYTES)}). Reduza ou comprima antes de anexar.`);
	}
	return validateImage({name: input.name, mime: input.mime, data: Buffer.from(raw, 'base64')});
}

/**
 * Reads a local image with the same checks. A secret-looking path is refused
 * before anything is read, and the real path is rechecked so a symlink cannot
 * smuggle one in. Pass `root` to also enforce the working-folder lock (with
 * `allowOutside` only after the user approved that exact path, like tools do).
 */
export function readImageFile(path: string, options: {root?: string; allowOutside?: boolean} = {}): ImageAttachment {
	if (looksSecretPath(path)) {
		throw new Error(`"${basename(path)}" parece arquivo de segredo e nunca é anexado.`);
	}
	const target = options.root ? inside(options.root, path, options.allowOutside) : path;
	let real: string;
	try {
		real = realpathSync(target);
	} catch {
		throw new Error(`Não achei a imagem: ${path}`);
	}
	if (looksSecretPath(real)) {
		throw new Error(`"${basename(path)}" aponta pra um arquivo de segredo e nunca é anexado.`);
	}
	const stat = statSync(real);
	if (!stat.isFile()) throw new Error(`Isso não é um arquivo de imagem: ${path}`);
	if (stat.size > MAX_IMAGE_BYTES) {
		throw new Error(`Imagem grande demais: ${formatBytes(stat.size)} (limite de ${formatBytes(MAX_IMAGE_BYTES)}). Reduza ou comprima antes de anexar.`);
	}
	return validateImage({name: basename(path), data: readFileSync(real)});
}

export function dataUriOf(attachment: ImageAttachment): string {
	return `data:${attachment.mime};base64,${attachment.base64}`;
}

/** Text stand-in for history/session files, so base64 never gets persisted or resent. */
export function attachmentPlaceholder(attachments: ImageAttachment[]): string {
	return attachments.map(attachment => `[imagem anexada: ${attachment.name}]`).join('\n');
}

// ---------------------------------------------------------------------------
// Vision detection
// ---------------------------------------------------------------------------

export type VisionSupport = {
	supported: boolean;
	/** Where the answer came from: an explicit flag, the model name, or no evidence. */
	source: 'registry' | 'model-name' | 'unknown';
	/** pt-BR sentence safe to show the user. */
	reason: string;
};

/**
 * Structural extras the coordinator may add to ProviderSpec / ModelInfo later.
 * When present they win over the name heuristic, in both directions.
 */
export type VisionHints = {
	providerId?: string;
	spec?: {id?: string; vision?: boolean};
	modelInfo?: ModelInfo & {vision?: boolean};
};

/** Known text-only families; checked first so e.g. deepseek-chat never slips through. */
const TEXT_ONLY: RegExp[] = [
	/^deepseek-(chat|reasoner|v[0-3]|coder)/,
	/^gpt-3\.5/,
	/^gpt-4(-\d{4}(?!-vision)|$)/, // plain gpt-4 (not 4o / 4.1 / turbo / vision)
	/^o1-(mini|preview)/,
	/^o3-mini/,
	/^claude-(2|instant)/,
	/^llama-3(\.1|\.3|-)/,
	/^mixtral/,
	/^codestral/,
	/embedding/,
	/^(whisper|tts|dall-e)/,
	/-tts($|-)/,
];

/** Families that are known to accept images. Anything else stays unknown. */
const VISION_MODELS: RegExp[] = [
	/^gpt-4o/,
	/^chatgpt-4o/,
	/^gpt-4\.1/,
	/^gpt-4-turbo/,
	/^gpt-4-vision/,
	/^gpt-4-\d{4}-vision/,
	/^gpt-5/,
	/^o1($|-)/,
	/^o3($|-)/,
	/^o4-mini/,
	/^claude-(3|4|sonnet-4|opus-4|haiku-4)/,
	/^gemini-(1\.5|2|3|4|helium)/,
	/^glm-[\d.]+v/,
	/^gemma-3/,
	/^deepseek-vl/,
	/^deepseek-v4/, // V4/V4.1 Flash: vision verified on BeaverNet (2026-12-23, real image test)
	/^gemma-4/,
	/^janus/,
	/qwen[^/]*[-_.]vl($|[-_.])/,
	/^qvq/,
	/llama-3\.2-\d+b-vision/,
	/^llama-4/,
	/^pixtral/,
	/^llava/,
	/^moondream/,
	/^minicpm-v/,
	/^internvl/,
	/^cogvlm/,
	/^phi-(3|4)[^/]*vision/,
	/^phi-4-multimodal/,
	/^command-a-vision/,
	/^grok-(2-vision|4)/,
	/vision/,
	/multimodal/,
	/[-_.]vl($|[-_.])/,
];

function baseModelId(model: string): string {
	const clean = model.trim().toLowerCase();
	// "openai/gpt-4o" and "blue/DeepSeek-V4.1-Flash": the family is the last segment.
	return clean.split('/').pop() ?? clean;
}

/**
 * Does this model accept images? Explicit registry flags win; otherwise an
 * honest name heuristic; unknown means no, never a hopeful yes.
 */
export function visionSupport(model: string, hints: VisionHints = {}): VisionSupport {
	const explicit = hints.modelInfo?.vision ?? hints.spec?.vision;
	if (explicit !== undefined) {
		return {
			supported: explicit,
			source: 'registry',
			reason: explicit ? `O provedor declara que ${model} aceita imagens.` : `O provedor declara que ${model} não aceita imagens.`,
		};
	}
	const id = baseModelId(model);
	if (TEXT_ONLY.some(pattern => pattern.test(id))) {
		return {supported: false, source: 'model-name', reason: `${model} é um modelo só de texto e não enxerga imagens.`};
	}
	if (VISION_MODELS.some(pattern => pattern.test(id))) {
		return {supported: true, source: 'model-name', reason: `${model} aceita imagens.`};
	}
	return {
		supported: false,
		source: 'unknown',
		reason: `Não sei se ${model} aceita imagens, então não vou mandar a imagem pra ele. Troque pra um modelo com visão (ex.: gpt-4o, claude-sonnet-4-5, gemini-2.5-flash) com /models.`,
	};
}

export function supportsVision(model: string, hints: VisionHints = {}): boolean {
	return visionSupport(model, hints).supported;
}

/** pt-BR fallback shown when the user attaches an image to a text-only model. */
export function visionFallbackMessage(model: string, hints: VisionHints = {}): string {
	return `${visionSupport(model, hints).reason} Sem problema: o RUNE descreve a imagem pelo BeaverNet grátis (DeepSeek V4.1 Flash, sem conta) e manda a descrição pra esse modelo. Se preferir visão direta, troque com /models pra um modelo com visão.`;
}

/** Gate for send paths: throws the fallback message instead of sending blind. */
export function assertVision(model: string, hints: VisionHints = {}): void {
	if (!supportsVision(model, hints)) throw new Error(visionFallbackMessage(model, hints));
}

// ---------------------------------------------------------------------------
// Multimodal content conversion
// ---------------------------------------------------------------------------

export type OpenAiContentPart =
	| {type: 'text'; text: string}
	| {type: 'image_url'; image_url: {url: string; detail?: 'auto' | 'low' | 'high'}};

export type AnthropicContentBlock =
	| {type: 'text'; text: string}
	| {type: 'image'; source: {type: 'base64'; media_type: ImageMime; data: string}};

function checkParts(text: string, attachments: ImageAttachment[]): string {
	if (attachments.length > MAX_IMAGES_PER_MESSAGE) {
		throw new Error(`Imagens demais numa mensagem só: ${attachments.length} (limite de ${MAX_IMAGES_PER_MESSAGE}). Mande em partes.`);
	}
	const clean = text.trim();
	if (!clean && attachments.length === 0) throw new Error('Mensagem vazia: escreva algo ou anexe uma imagem.');
	return clean;
}

/** OpenAI-compatible content array (also Copilot, OpenRouter, Gemini-compat, Ollama...). */
export function toOpenAiContent(text: string, attachments: ImageAttachment[], options: {detail?: 'auto' | 'low' | 'high'} = {}): OpenAiContentPart[] {
	const clean = checkParts(text, attachments);
	const parts: OpenAiContentPart[] = attachments.map(attachment => ({
		type: 'image_url',
		image_url: {url: dataUriOf(attachment), ...(options.detail ? {detail: options.detail} : {})},
	}));
	if (clean) parts.unshift({type: 'text', text: clean});
	return parts;
}

/** Anthropic Messages content blocks (base64 source, no data URI). */
export function toAnthropicContent(text: string, attachments: ImageAttachment[]): AnthropicContentBlock[] {
	const clean = checkParts(text, attachments);
	const blocks: AnthropicContentBlock[] = attachments.map(attachment => ({
		type: 'image',
		source: {type: 'base64', media_type: attachment.mime, data: attachment.base64},
	}));
	if (clean) blocks.unshift({type: 'text', text: clean});
	return blocks;
}

/** Picks the wire format from the provider kind ('copilot' speaks OpenAI). */
export function buildMultimodalContent(
	text: string,
	attachments: ImageAttachment[],
	kind: 'openai' | 'anthropic' | 'copilot',
	options: {detail?: 'auto' | 'low' | 'high'} = {},
): OpenAiContentPart[] | AnthropicContentBlock[] {
	return kind === 'anthropic' ? toAnthropicContent(text, attachments) : toOpenAiContent(text, attachments, options);
}
