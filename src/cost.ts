import type {Usage} from './types.js';

/**
 * Money cost of a call, as an honest estimate. Only widely known paid models
 * have a price here; a free/local provider is an explicit zero, and anything
 * unknown returns null instead of an invented number. Prices are public list
 * prices in USD per 1M tokens (input/output), cache discounts ignored, and
 * they drift over time: the label always carries "≈" for that reason.
 */

export type ModelPrice = {
	inputPerMillion: number;
	outputPerMillion: number;
	/** The table entry that matched, e.g. "gpt-4o-mini". */
	matched: string;
};

export type CostEstimate = {
	usd: number;
	/** pt-BR, ready to show: "≈ US$ 0,0123" or "grátis". */
	label: string;
	free: boolean;
	price?: ModelPrice;
};

/** Structural extras so the coordinator can pass a ProviderSpec as-is. */
export type CostHints = {
	spec?: {id?: string; freeNote?: string; keyless?: boolean};
};

/** Registry presets that cost the user nothing per token (free tiers + local). */
export const FREE_PROVIDER_IDS: ReadonlySet<string> = new Set([
	'beavernet',
	'inferaft',
	'munito',
	'orcarouter',
	'vaaya',
	'kilo',
	'cohere',
	'cloudflare',
	'siliconflow',
	'llm7',
	'ollama',
	'lmstudio',
]);

/**
 * Ordered most-specific first: gpt-4o-mini must win over gpt-4o, flash-lite
 * over flash. Patterns run on the last "/" segment, lowercased, so dated ids
 * (gpt-4o-2024-08-06, claude-sonnet-4-5-20250929) still match their family.
 */
const PRICES: Array<{pattern: RegExp; matched: string; input: number; output: number}> = [
	// OpenAI
	{pattern: /^gpt-4o-mini/, matched: 'gpt-4o-mini', input: 0.15, output: 0.6},
	{pattern: /^gpt-4o/, matched: 'gpt-4o', input: 2.5, output: 10},
	{pattern: /^chatgpt-4o/, matched: 'gpt-4o', input: 2.5, output: 10},
	{pattern: /^gpt-4\.1-nano/, matched: 'gpt-4.1-nano', input: 0.1, output: 0.4},
	{pattern: /^gpt-4\.1-mini/, matched: 'gpt-4.1-mini', input: 0.4, output: 1.6},
	{pattern: /^gpt-4\.1/, matched: 'gpt-4.1', input: 2, output: 8},
	{pattern: /^gpt-5-nano/, matched: 'gpt-5-nano', input: 0.05, output: 0.4},
	{pattern: /^gpt-5-mini/, matched: 'gpt-5-mini', input: 0.25, output: 2},
	{pattern: /^gpt-5/, matched: 'gpt-5', input: 1.25, output: 10},
	{pattern: /^o4-mini/, matched: 'o4-mini', input: 1.1, output: 4.4},
	// Anthropic (both id styles: claude-3-5-sonnet-... and claude-sonnet-4-5-...)
	{pattern: /^claude-(3-5-sonnet|sonnet-4|3-7-sonnet)/, matched: 'claude sonnet', input: 3, output: 15},
	{pattern: /^claude-(opus-4|3-opus)/, matched: 'claude opus', input: 15, output: 75},
	{pattern: /^claude-haiku-4/, matched: 'claude haiku 4', input: 1, output: 5},
	{pattern: /^claude-3-5-haiku/, matched: 'claude haiku 3.5', input: 0.8, output: 4},
	{pattern: /^claude-3-haiku/, matched: 'claude haiku 3', input: 0.25, output: 1.25},
	// DeepSeek official API only; the free V4.1 presets are zero via provider.
	{pattern: /^deepseek-chat/, matched: 'deepseek-chat', input: 0.27, output: 1.1},
	{pattern: /^deepseek-reasoner/, matched: 'deepseek-reasoner', input: 0.55, output: 2.19},
	// Google Gemini (pro price is the <=200k-context tier)
	{pattern: /^gemini-2\.5-flash-lite/, matched: 'gemini-2.5-flash-lite', input: 0.1, output: 0.4},
	{pattern: /^gemini-2\.5-flash/, matched: 'gemini-2.5-flash', input: 0.3, output: 2.5},
	{pattern: /^gemini-2\.5-pro/, matched: 'gemini-2.5-pro', input: 1.25, output: 10},
	{pattern: /^gemini-2\.0-flash-lite/, matched: 'gemini-2.0-flash-lite', input: 0.075, output: 0.3},
	{pattern: /^gemini-2\.0-flash/, matched: 'gemini-2.0-flash', input: 0.1, output: 0.4},
	{pattern: /^gemini-1\.5-flash/, matched: 'gemini-1.5-flash', input: 0.075, output: 0.3},
	{pattern: /^gemini-1\.5-pro/, matched: 'gemini-1.5-pro', input: 1.25, output: 5},
];

function baseModelId(model: string): string {
	const clean = model.trim().toLowerCase();
	return clean.split('/').pop() ?? clean;
}

/** True for free-tier/local providers and OpenRouter-style ":free" models. */
export function isFreeProvider(providerId: string | undefined, model = '', hints: CostHints = {}): boolean {
	const id = (providerId ?? hints.spec?.id ?? '').trim().toLowerCase();
	if (FREE_PROVIDER_IDS.has(id)) return true;
	// A spec carrying the registry's free-tier warning is a free tier by definition.
	if (hints.spec?.freeNote) return true;
	return baseModelId(model).endsWith(':free') || model.trim().toLowerCase().endsWith(':free');
}

/** Table price for a model, or null when it is not a known paid model. */
export function priceFor(model: string): ModelPrice | null {
	const id = baseModelId(model);
	if (id.endsWith(':free')) return null; // free variant: zero via estimateCost, not the paid price
	for (const entry of PRICES) {
		if (entry.pattern.test(id)) {
			return {inputPerMillion: entry.input, outputPerMillion: entry.output, matched: entry.matched};
		}
	}
	return null;
}

/** "US$ 1,50"; sub-cent amounts keep 4 decimals so they do not read as zero. */
export function formatCost(usd: number): string {
	const value = Number.isFinite(usd) && usd > 0 ? usd : 0;
	return new Intl.NumberFormat('pt-BR', {
		style: 'currency',
		currency: 'USD',
		minimumFractionDigits: 2,
		maximumFractionDigits: value > 0 && value < 0.01 ? 4 : 2,
	}).format(value);
}

function cleanTokens(value: number): number {
	return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Estimated cost of one call. Free provider/model: explicit zero. Known paid
 * model: table price. Anything else (including Copilot, which is a
 * subscription, not per-token): null, never a made-up number.
 */
export function estimateCost(model: string, providerId: string | undefined, usage: Usage, hints: CostHints = {}): CostEstimate | null {
	if (isFreeProvider(providerId, model, hints)) {
		return {usd: 0, label: 'grátis', free: true};
	}
	if ((providerId ?? hints.spec?.id ?? '').trim().toLowerCase() === 'copilot') return null;
	const price = priceFor(model);
	if (!price) return null;
	const usd = (cleanTokens(usage.input) * price.inputPerMillion + cleanTokens(usage.output) * price.outputPerMillion) / 1_000_000;
	return {usd, label: `≈ ${formatCost(usd)}`, free: false, price};
}

/** Why there is no number, for UIs that would otherwise show a blank. */
export function costNote(model: string, providerId: string | undefined, hints: CostHints = {}): string | undefined {
	if (isFreeProvider(providerId, model, hints)) return 'Provedor grátis: custo zero nesta chamada.';
	if ((providerId ?? hints.spec?.id ?? '').trim().toLowerCase() === 'copilot') {
		return 'GitHub Copilot é assinatura, não cobra por token: sem custo por chamada pra estimar.';
	}
	if (!priceFor(model)) return `Sem preço conhecido pra ${model} na tabela do RUNE: custo não estimado.`;
	return undefined;
}

export type SessionCostSnapshot = {
	usd: number;
	calls: number;
	knownCalls: number;
	freeCalls: number;
	unknownCalls: number;
	label: string;
};

/** Running total for one conversation; unknown calls are counted, not hidden. */
export class SessionCost {
	#usd = 0;
	#calls = 0;
	#knownCalls = 0;
	#freeCalls = 0;
	#unknownCalls = 0;

	/** Adds one call's usage and returns that call's estimate (or null). */
	add(model: string, providerId: string | undefined, usage: Usage, hints: CostHints = {}): CostEstimate | null {
		const estimate = estimateCost(model, providerId, usage, hints);
		this.#calls += 1;
		if (!estimate) {
			this.#unknownCalls += 1;
		} else if (estimate.free) {
			this.#freeCalls += 1;
		} else {
			this.#knownCalls += 1;
			this.#usd += estimate.usd;
		}
		return estimate;
	}

	get totalUsd(): number {
		return this.#usd;
	}

	get calls(): number {
		return this.#calls;
	}

	get unknownCalls(): number {
		return this.#unknownCalls;
	}

	reset(): void {
		this.#usd = 0;
		this.#calls = 0;
		this.#knownCalls = 0;
		this.#freeCalls = 0;
		this.#unknownCalls = 0;
	}

	/** pt-BR one-liner for a status bar: total, "grátis até aqui", or unknown. */
	label(): string {
		if (this.#calls === 0) return 'sem custo ainda';
		if (this.#knownCalls === 0 && this.#unknownCalls === 0) return 'grátis até aqui';
		if (this.#knownCalls === 0) return 'custo desconhecido (modelo sem preço na tabela)';
		const base = `≈ ${formatCost(this.#usd)} na conversa`;
		return this.#unknownCalls > 0 ? `${base} + ${this.#unknownCalls} chamada(s) sem preço conhecido` : base;
	}

	snapshot(): SessionCostSnapshot {
		return {
			usd: this.#usd,
			calls: this.#calls,
			knownCalls: this.#knownCalls,
			freeCalls: this.#freeCalls,
			unknownCalls: this.#unknownCalls,
			label: this.label(),
		};
	}
}
