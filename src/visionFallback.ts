import {buildProvider, findSpec} from './registry.js';
import type {FetchLike, Message} from './types.js';
import type {ImageAttachment} from './vision.js';

/**
 * When the chosen model cannot see, the image still gets understood: the
 * keyless BeaverNet DeepSeek V4.1 Flash has verified vision (real image
 * test 2026-12-23) and needs no account, so it describes the image and the
 * description travels as text to the user's model. No dead end.
 */
export const VISION_FALLBACK_PROVIDER = 'beavernet';
export const VISION_FALLBACK_MODEL = 'blue/DeepSeek-V4.1-Flash';

export type DescribeImages = (images: ImageAttachment[], prompt: string, signal: AbortSignal) => Promise<string>;

export async function describeImagesViaBeaverNet(
	images: ImageAttachment[],
	prompt: string,
	signal: AbortSignal,
	fetchImpl: FetchLike = fetch,
): Promise<string> {
	const spec = findSpec(VISION_FALLBACK_PROVIDER);
	if (!spec) throw new Error('provedor de visão grátis não encontrado');
	const provider = buildProvider(spec, fetchImpl);
	const question = prompt.trim() || 'Descreve esta imagem.';
	const message: Message = {
		role: 'user',
		content:
			`Descreve em português, com detalhe útil pra um assistente de programação, o que aparece nesta(s) imagem(ns), ` +
			`transcrevendo todo texto visível. Pergunta do usuário: ${question}`,
		images,
	};
	const result = await provider.chat({
		model: VISION_FALLBACK_MODEL,
		messages: [message],
		tools: [],
		signal,
		onEvent: () => undefined,
	});
	const text = result.text.trim();
	if (!text) throw new Error('o modelo de visão grátis devolveu descrição vazia');
	return text;
}
