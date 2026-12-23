import {sseMessages} from '../sse.js';
import {toOpenAiContent} from '../vision.js';
import type {ToolSchema} from '../types.js';
import {CorruptOutputError, RateLimitError, looksCorrupted, type ChatRequest, type ChatResult, type FetchLike, type Message, type ModelInfo, type Provider, type ProviderAuth, type ToolCall, type Usage} from '../types.js';

const REQUEST_TIMEOUT_MS = 300_000;

export function trimSlash(url: string): string {
	return url.replace(/\/+$/, '');
}

/** Google lists ids as `models/gemini-…` but its OpenAI-compatible chat
 * endpoint wants the bare id — sending the prefix 404s every model. */
export function normalizeModelId(id: string): string {
	return id.startsWith('models/') ? id.slice('models/'.length) : id;
}

/** Google's catalog mixes chat models with embedding/image/video/audio ones
 * that cannot answer a chat; offering them only produces errors. */
const NON_CHAT_GOOGLE = /(embedding|imagen|veo|tts|aqa|computer-use|deep-research|antigravity)/i;

/** Turns an HTTP failure into a sentence the user can act on. */
export async function failure(response: Response): Promise<Error> {
	const body = (await response.text().catch(() => '')).slice(0, 400);
	if (body.includes('agent_needs_key')) {
		return new Error('O BeaverNet recusou ferramentas sem chave (agent_needs_key). Atualiza o RUNE ou conecta uma chave bn- em /connect.');
	}
	const apiMessage = (() => {
		try {
			return (JSON.parse(body) as {error?: {message?: string}}).error?.message ?? '';
		} catch {
			return '';
		}
	})();
	if (/api key not valid|api_key_invalid/i.test(body)) {
		return new Error('A chave de API não é válida. Cria uma nova no link do provedor em /connect e cola de novo — sem espaços antes/depois.');
	}
	if (response.status === 401 || response.status === 403) {
		return new Error(`Acesso negado (${response.status}). Confira a chave em /connect — ela precisa ser do provedor escolhido e estar ativa. ${apiMessage}`.trim());
	}
	if (response.status === 404) {
		return new Error(`Modelo não encontrado (404). Ele pode ter sido aposentado ou não aceitar chat — abre o seletor de modelo no chat e escolhe outro da lista. ${apiMessage}`.trim());
	}
	if (response.status === 400 && apiMessage) {
		return new Error(`O provedor recusou o pedido (400): ${apiMessage}`);
	}
	if (response.status === 429) {
		const now = Date.now();
		const retryAfter = response.headers.get('Retry-After')?.trim();
		const delay = retryAfter && /^\d+(?:\.\d+)?$/.test(retryAfter)
			? Number(retryAfter) * 1000
			: retryAfter ? Date.parse(retryAfter) - now : NaN;
		return new RateLimitError(now + (Number.isFinite(delay) ? Math.max(1000, delay) : 60_000));
	}
	return new Error(`${response.status} ${response.statusText}. ${body}`.trim());
}

const NETWORK_REASONS: Record<string, string> = {
	UND_ERR_CONNECT_TIMEOUT: 'a conexão não respondeu',
	ETIMEDOUT: 'a conexão não respondeu',
	ECONNREFUSED: 'a conexão foi recusada',
	ECONNRESET: 'a conexão foi cortada',
	ENOTFOUND: 'o endereço não existe',
	EAI_AGAIN: 'o DNS não respondeu',
	SELF_SIGNED_CERT_IN_CHAIN: 'certificado interceptado pela rede',
	UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'certificado interceptado pela rede',
};

/** `fetch failed` says nothing; name the host and the likely cause instead. */
export function networkFailure(error: unknown, url: string): Error {
	const code = (error as {name?: string})?.name === 'TimeoutError' ? 'ETIMEDOUT' : (error as {cause?: {code?: string}})?.cause?.code;
	const reason = code ? NETWORK_REASONS[code] : undefined;
	if (!reason) return error instanceof Error ? error : new Error(String(error));
	const host = new URL(url).host;
	return new Error(`${host}: ${reason} (bloqueio de rede?)`);
}

async function request(fetchImpl: FetchLike, url: string, init: RequestInit & {signal: AbortSignal}): Promise<Response> {
	try {
		return await fetchImpl(url, init);
	} catch (error) {
		// Only a user cancel stays as-is; a timeout means the server never answered.
		if (init.signal.aborted && (init.signal.reason as {name?: string})?.name !== 'TimeoutError') throw error;
		throw networkFailure(error, url);
	}
}

type ApiMessage = Record<string, unknown>;

export function toOpenAiMessages(messages: Message[]): ApiMessage[] {
	return messages.map((message): ApiMessage => {
		if (message.role === 'tool') {
			return {role: 'tool', tool_call_id: message.toolCallId ?? '', content: message.content};
		}
		if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
			return {
				role: 'assistant',
				content: message.content || null,
				tool_calls: message.toolCalls.map(call => ({
					id: call.id,
					type: 'function',
					function: {name: call.name, arguments: call.arguments},
					...(call.extra !== undefined ? {extra_content: call.extra} : {}),
				})),
			};
		}
		if (message.role === 'user' && message.images?.some(img => img.base64)) {
			return {role: 'user', content: toOpenAiContent(message.content, message.images.filter(img => img.base64))};
		}
		return {role: message.role, content: message.content};
	});
}

type Delta = {
	content?: unknown;
	reasoning_content?: unknown;
	reasoning?: unknown;
	tool_calls?: Array<{index?: number; id?: string; function?: {name?: string; arguments?: string}; extra_content?: unknown}>;
};


/** Keyless BeaverNet rejects native tools, so tools travel as fenced JSON text. */
export function textToolsPrompt(tools: ToolSchema[]): string {
	return [
		'Ferramentas: neste modo sem chave você NÃO tem function calling nativo.',
		'Para chamar uma ferramenta, responda SOMENTE com um bloco neste formato exato, sem texto antes ou depois:',
		'```rune-tool',
		'{"name":"nome_da_ferramenta","arguments":{...}}',
		'```',
		'Uma chamada por resposta. Depois o resultado volta como mensagem de ferramenta e você continua.',
		'Quando não precisar de ferramenta, responda normalmente em texto, sem o bloco.',
		`Ferramentas disponíveis: ${JSON.stringify(tools)}`,
	].join('\n');
}

/** Pulls fenced rune-tool blocks out of the answer; unknown tools are dropped. */
export function parseTextToolCalls(text: string, tools: ToolSchema[]): {text: string; toolCalls: ToolCall[]} {
	const allowed = new Set(tools.map(tool => tool.name));
	const toolCalls: ToolCall[] = [];
	const clean = text.replace(/```rune-tool\s*\n([\s\S]*?)```/g, (_block, body: string) => {
		try {
			const parsed = JSON.parse(body.trim()) as {name?: unknown; arguments?: unknown};
			if (typeof parsed.name === 'string' && allowed.has(parsed.name)) {
				toolCalls.push({
					id: `call_${toolCalls.length + 1}`,
					name: parsed.name,
					arguments: typeof parsed.arguments === 'string' ? parsed.arguments : JSON.stringify(parsed.arguments ?? {}),
				});
				return '';
			}
		} catch {
			// Malformed block stays visible so the user sees what the model did.
		}
		return _block;
	});
	// The model sometimes answers in its native DSML tool syntax instead.
	const dsml = /<｜DSML｜\s*invoke name="([^"]+)">([\s\S]*?)<\/｜DSML｜\s*invoke>/g;
	const stripped = clean.replace(dsml, (_block, name: string, body: string) => {
		if (!allowed.has(name)) return _block;
		const args: Record<string, unknown> = {};
		for (const param of body.matchAll(/<｜DSML｜\s*parameter name="([^"]+)"[^>]*>([\s\S]*?)<\/｜DSML｜\s*parameter>/g)) {
			args[param[1] ?? ''] = (param[2] ?? '').trim();
		}
		toolCalls.push({id: `call_${toolCalls.length + 1}`, name, arguments: JSON.stringify(args)});
		return '';
	}).replace(/<｜DSML｜\s*calls>|<\/｜DSML｜\s*calls>/g, '');
	return {text: stripped.trim(), toolCalls};
}

/** Any server that speaks `/chat/completions`: OpenAI, OpenRouter, Groq, Ollama, Copilot... */
export function openAiProvider(id: string, auth: ProviderAuth, fetchImpl: FetchLike = fetch, options: {streamUsage?: boolean} = {}): Provider {
	return {
		id,

		async chat({model, messages, tools, signal, onEvent}: ChatRequest): Promise<ChatResult> {
			const {baseUrl, headers, textTools} = await auth();
			const useTextTools = Boolean(textTools && tools.length > 0);
			const response = await request(fetchImpl, `${trimSlash(baseUrl)}/chat/completions`, {
				method: 'POST',
				headers: {'Content-Type': 'application/json', Accept: 'text/event-stream', ...headers},
				body: JSON.stringify({
					model: normalizeModelId(model),
					messages: toOpenAiMessages(useTextTools ? [...messages, {role: 'system', content: textToolsPrompt(tools)}] : messages),
					stream: true,
					max_tokens: 8192,
					// Keyless BeaverNet caps output at 512 tokens INCLUDING
					// reasoning, so thinking alone ate the whole answer and it
					// arrived cut. No reasoning there: all 512 go to content/tools.
					...(useTextTools ? {reasoning_effort: 'none'} : {}),
					...(options.streamUsage ? {stream_options: {include_usage: true}} : {}),
					...(tools.length > 0 && !useTextTools
						? {
								tools: tools.map(tool => ({
									type: 'function',
									function: {name: tool.name, description: tool.description, parameters: tool.parameters},
								})),
								tool_choice: 'auto',
							}
						: {}),
				}),
				signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
			});
			if (!response.ok || !response.body) throw await failure(response);

			let text = '';
			let usage: Usage | undefined;
			let finishReason: string | undefined;
			const pending = new Map<number, {id: string; name: string; args: string; extra?: unknown}>();

			for await (const message of sseMessages(response.body)) {
				if (message.data === '[DONE]') break;
				let event: {choices?: Array<{delta?: Delta; finish_reason?: string | null}>; usage?: {prompt_tokens?: number; completion_tokens?: number}};
				try {
					event = JSON.parse(message.data) as typeof event;
				} catch {
					continue;
				}
				if (event.usage && typeof event.usage.prompt_tokens === 'number') {
					usage = {input: event.usage.prompt_tokens, output: event.usage.completion_tokens ?? 0};
				}
				if (event.choices?.[0]?.finish_reason) finishReason = event.choices[0].finish_reason;
				const delta = event.choices?.[0]?.delta;
				if (!delta) continue;

				if (typeof delta.content === 'string' && delta.content) {
					text += delta.content;
					// Checked on the tail only, so a long answer is not rescanned on every chunk.
					if (looksCorrupted(text.slice(-200))) throw new CorruptOutputError();
					// Text-tool mode buffers: the fenced call must not flash on screen.
					if (!useTextTools) onEvent({type: 'text', text: delta.content});
				}
				const reasoning = delta.reasoning_content ?? delta.reasoning;
				if (typeof reasoning === 'string' && reasoning) onEvent({type: 'thinking', text: reasoning});

				for (const piece of delta.tool_calls ?? []) {
					const index = piece.index ?? 0;
					const call = pending.get(index) ?? {id: '', name: '', args: ''};
					if (piece.id) call.id = piece.id;
					if (piece.function?.name) call.name += piece.function.name;
					if (piece.function?.arguments) call.args += piece.function.arguments;
					// Gemini 3 signs tool calls; dropping the signature breaks the next turn.
					if (piece.extra_content !== undefined) call.extra = piece.extra_content;
					pending.set(index, call);
				}
			}

			if (useTextTools) {
				const parsed = parseTextToolCalls(text, tools);
				if (parsed.text) onEvent({type: 'text', text: parsed.text});
				return {text: parsed.text, toolCalls: parsed.toolCalls, ...(usage ? {usage} : {}), ...(finishReason ? {finishReason} : {})};
			}

			const toolCalls: ToolCall[] = [...pending.entries()]
				.sort(([a], [b]) => a - b)
				.filter(([, call]) => call.name)
				.map(([index, call]) => ({id: call.id || `call_${index}`, name: call.name, arguments: call.args || '{}', ...(call.extra !== undefined ? {extra: call.extra} : {})}));

			return {text, toolCalls, ...(usage ? {usage} : {}), ...(finishReason ? {finishReason} : {})};
		},

		async listModels(signal: AbortSignal): Promise<ModelInfo[]> {
			const {baseUrl, headers} = await auth();
			const response = await request(fetchImpl, `${trimSlash(baseUrl)}/models`, {headers, signal});
			if (!response.ok) throw await failure(response);
			const body = (await response.json()) as unknown;
			const list = Array.isArray(body) ? body : (body as {data?: unknown}).data;
			if (!Array.isArray(list)) return [];
			return list
				.filter((entry): entry is RawModel => typeof (entry as {id?: unknown})?.id === 'string')
				.filter(entry => entry.model_picker_enabled !== false)
				.filter(entry => !entry.id.startsWith('models/') || !NON_CHAT_GOOGLE.test(entry.id))
				.map(entry => {
					const context = contextOf(entry);
					const vision = visionOf(entry);
					return {id: normalizeModelId(entry.id), ...(context ? {context} : {}), ...(vision !== undefined ? {vision} : {})};
				})
				.sort((a, b) => a.id.localeCompare(b.id));
		},
	};
}

type RawModel = {
	id: string;
	model_picker_enabled?: boolean;
	context_length?: unknown;
	context_window?: unknown;
	max_model_len?: unknown;
	capabilities?: {limits?: {max_context_window_tokens?: unknown}; vision?: unknown; supports_vision?: unknown};
};

/** BeaverNet-style catalogs declare vision per model ('verified'/'no'); trust that over the name. */
export function visionOf(entry: RawModel): boolean | undefined {
	const raw = entry.capabilities?.vision ?? entry.capabilities?.supports_vision;
	if (raw === true || raw === 'verified' || raw === 'yes' || raw === 'true') return true;
	if (raw === false || raw === 'no' || raw === 'false') return false;
	return undefined;
}

/** Each server names the context window differently: Copilot, OpenRouter, Groq, vLLM. */
export function contextOf(entry: RawModel): number | undefined {
	for (const value of [entry.capabilities?.limits?.max_context_window_tokens, entry.context_length, entry.context_window, entry.max_model_len]) {
		if (typeof value === 'number' && value > 0) return value;
	}
	return undefined;
}
