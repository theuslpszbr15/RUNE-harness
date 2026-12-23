import type {Message, ToolCall} from './types.js';

/**
 * Persisted reasoning (thinking): saved next to the assistant message so a
 * resumed session can show it again, but not resent raw to the API by
 * default — it costs tokens and most providers ignore or reject it.
 * The field is optional, so old session files load unchanged.
 */

/** Until types.ts grows `reasoning?: string`, this is the persisted shape. */
export type MessageWithReasoning = Message & {reasoning?: string};

export const MAX_REASONING_CHARS = 100_000;

function cleanReasoning(text: string | undefined, maxChars = MAX_REASONING_CHARS): string | undefined {
	const trimmed = text?.trim();
	if (!trimmed) return undefined;
	if (trimmed.length <= maxChars) return trimmed;
	return `${trimmed.slice(0, maxChars)}\n[… raciocínio cortado ao salvar]`;
}

/** Copy of the message with the reasoning attached (or removed, when empty). */
export function withReasoning(message: Message, reasoning: string | undefined): MessageWithReasoning {
	const clean = cleanReasoning(reasoning);
	const {reasoning: _dropped, ...rest} = message as MessageWithReasoning;
	return clean ? {...rest, reasoning: clean} : rest;
}

export function reasoningOf(message: Message): string | undefined {
	return cleanReasoning((message as MessageWithReasoning).reasoning);
}

export function stripReasoning(message: Message): Message {
	const {reasoning: _dropped, ...rest} = message as MessageWithReasoning;
	return rest;
}

/**
 * Collects streamed thinking chunks for one step; take() hands the whole
 * text over to attach to the assistant message that step produces.
 */
export class ReasoningCollector {
	private buffer = '';

	push(text: string): void {
		// Cap while streaming too: a runaway model must not grow memory forever.
		if (this.buffer.length < MAX_REASONING_CHARS) this.buffer += text;
	}

	peek(): string {
		return this.buffer;
	}

	take(): string {
		const text = this.buffer;
		this.buffer = '';
		return text;
	}

	reset(): void {
		this.buffer = '';
	}
}

/** JSON-safe copies for saveSession; empty reasoning is omitted, keeping the old format. */
export function serializeMessages(messages: Message[]): MessageWithReasoning[] {
	return messages.map(message => withReasoning(message, reasoningOf(message)));
}

const ROLES = new Set(['system', 'user', 'assistant', 'tool']);

function isToolCall(value: unknown): value is ToolCall {
	if (typeof value !== 'object' || value === null) return false;
	const call = value as Record<string, unknown>;
	return typeof call['id'] === 'string' && typeof call['name'] === 'string' && typeof call['arguments'] === 'string';
}

/**
 * Tolerant migration for session files: old files have no reasoning field,
 * some drafts used `thinking`/`reasoningContent`; both become `reasoning`.
 * Anything malformed is dropped instead of poisoning the next request.
 */
export function deserializeMessages(raw: unknown): MessageWithReasoning[] {
	if (!Array.isArray(raw)) return [];
	const messages: MessageWithReasoning[] = [];
	for (const item of raw) {
		if (typeof item !== 'object' || item === null) continue;
		const record = item as Record<string, unknown>;
		if (typeof record['role'] !== 'string' || !ROLES.has(record['role'])) continue;
		if (typeof record['content'] !== 'string') continue;
		const message: MessageWithReasoning = {
			role: record['role'] as Message['role'],
			content: record['content'],
		};
		if (Array.isArray(record['toolCalls'])) {
			const calls = record['toolCalls'].filter(isToolCall);
			if (calls.length > 0) message.toolCalls = calls;
		}
		if (Array.isArray(record['images'])) {
			// Metadata only: base64 is never persisted, so it never comes back.
			const images = record['images'].flatMap(item => {
				if (typeof item !== 'object' || item === null) return [];
				const img = item as Record<string, unknown>;
				if (typeof img['name'] !== 'string' || typeof img['mime'] !== 'string') return [];
				return [{name: img['name'], mime: img['mime'] as never, bytes: typeof img['bytes'] === 'number' ? img['bytes'] : 0, base64: ''}];
			});
			if (images.length > 0) message.images = images;
		}
		if (typeof record['toolCallId'] === 'string') message.toolCallId = record['toolCallId'];
		if (typeof record['name'] === 'string') message.name = record['name'];
		const reasoning = [record['reasoning'], record['thinking'], record['reasoningContent']]
			.find(value => typeof value === 'string') as string | undefined;
		const clean = cleanReasoning(reasoning);
		if (clean && message.role === 'assistant') message.reasoning = clean;
		messages.push(message);
	}
	return messages;
}

export type HistoryOptions = {
	/**
	 * false (default): reasoning stays out of the API request.
	 * true: keep the field on every assistant message (provider must support it).
	 * 'tool-calls': keep it only where the assistant called tools — some
	 * thinking APIs (DeepSeek) demand the reasoning back on those turns.
	 */
	includeReasoning?: boolean | 'tool-calls';
};

/** The history actually sent to the model; the saved session keeps everything. */
export function historyForModel(messages: Message[], options: HistoryOptions = {}): Message[] {
	const include = options.includeReasoning ?? false;
	return messages.map(message => {
		const reasoning = reasoningOf(message);
		if (!reasoning) return stripReasoning(message);
		const keep = include === true || (include === 'tool-calls' && Boolean(message.toolCalls?.length));
		return keep ? {...stripReasoning(message), reasoning} as MessageWithReasoning : stripReasoning(message);
	});
}

/** Reasoning blocks to re-render when a session is resumed in the UI. */
export function reasoningBlocks(messages: Message[]): {messageIndex: number; text: string}[] {
	const blocks: {messageIndex: number; text: string}[] = [];
	messages.forEach((message, messageIndex) => {
		const text = reasoningOf(message);
		if (text) blocks.push({messageIndex, text});
	});
	return blocks;
}
