import type {ImageAttachment} from './vision.js';

export type {ImageAttachment};

export type Role = 'system' | 'user' | 'assistant' | 'tool';

export type ToolCall = {id: string; name: string; arguments: string; /** Provider extras to echo back (Gemini thought signature). */ extra?: unknown};

export type Message = {
	role: Role;
	content: string;
	toolCalls?: ToolCall[];
	toolCallId?: string;
	name?: string;
	/** Images attached to a user message; base64 is stripped before saving. */
	images?: ImageAttachment[];
	/** Model reasoning for an assistant step; shown on resume, not resent by default. */
	reasoning?: string;
};

export type Usage = {input: number; output: number};

export type StreamEvent =
	| {type: 'text'; text: string}
	| {type: 'thinking'; text: string}
	/** Provider silent for a while (queue/long reasoning): keep the UI honest. */
	| {type: 'waiting'; seconds: number};

export type ToolSchema = {
	name: string;
	description: string;
	parameters: Record<string, unknown>;
};

export type ChatRequest = {
	model: string;
	messages: Message[];
	tools: ToolSchema[];
	signal: AbortSignal;
	onEvent: (event: StreamEvent) => void;
};

export type ChatResult = {text: string; toolCalls: ToolCall[]; usage?: Usage; finishReason?: string};

export type ModelInfo = {id: string; context?: number; vision?: boolean};

export interface Provider {
	readonly id: string;
	chat(request: ChatRequest): Promise<ChatResult>;
	listModels(signal: AbortSignal): Promise<ModelInfo[]>;
}

/** Resolved on every call so short-lived tokens (Copilot) can refresh themselves. */
export type ProviderAuth = () => Promise<{baseUrl: string; headers: Record<string, string>; textTools?: boolean}>;

export type FetchLike = typeof fetch;

export class RateLimitError extends Error {
	constructor(readonly retryAt: number) {
		const seconds = Math.max(1, Math.ceil((retryAt - Date.now()) / 1000));
		super(`Fila ou limite do provedor (429). Aguarde ${seconds}s e tente de novo: pode ser fila ou cota do período cheia, e sem chave o limite é menor. Se persistir, conecte uma chave grátis ou use outro provedor com /models.`);
		this.name = 'RateLimitError';
	}
}

/** The provider leaked the model's internal control tokens: the text is garbage and must not be kept. */
export class CorruptOutputError extends Error {
	constructor() {
		super('O modelo devolveu texto corrompido (tokens internos vazando do provedor). Tente de novo ou troque o modelo com /models.');
		this.name = 'CorruptOutputError';
	}
}

const CONTROL_TOKEN = /<\|(?:reserved_token_\d+|open|close|sep|im_start|im_end|im_sep|endoftext|start_header_id|end_header_id|eot_id)\|>/;

export function looksCorrupted(text: string): boolean {
	return CONTROL_TOKEN.test(text);
}

export type AgentMode = 'build' | 'plan';
