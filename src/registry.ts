import {secretStore, settingsStore} from './store.js';
import {anthropicProvider} from './providers/anthropic.js';
import {COPILOT_HEADERS, currentCopilot, savedCopilotSession} from './providers/copilot.js';
import {openAiProvider} from './providers/openai.js';
import type {FetchLike, Provider} from './types.js';

export type ProviderKind = 'openai' | 'anthropic' | 'copilot';

export type ProviderSpec = {
	id: string;
	label: string;
	kind: ProviderKind;
	baseUrl: string;
	/** Environment variable that can supply the key instead of the saved one. */
	envKey?: string;
	/** Local servers need no key at all. */
	keyless?: boolean;
	/** Works with no key; a pasted key only raises the limit. */
	optionalKey?: boolean;
	/** Keyless mode rejects native tools, so they travel as text (BeaverNet only). */
	textToolsWhenKeyless?: boolean;
	/** Keyless mode wants the literal Bearer none instead of no header (BeaverNet). */
	bearerNoneWhenKeyless?: boolean;
	/** How this provider's keys start, to warn about a key pasted into the wrong place. */
	keyPrefix?: string;
	defaultModel?: string;
	/** Third-party free tier: shown on the key screen so nobody pastes a secret into it blind. */
	freeNote?: string;
	/** Where the user gets their own key in about a minute. */
	signupUrl?: string;
}

const FREE_NOTE = 'Provedor grátis de terceiro: ele vê teus prompts, então não manda segredo nem código privado. O limite pode mudar sem aviso.';

/** Ready-made entries: pick one in /connect and paste the key. */
export const PRESETS: ProviderSpec[] = [
	{id: 'copilot', label: 'GitHub Copilot', kind: 'copilot', baseUrl: '', defaultModel: 'gpt-4.1'},
	{id: 'openai', label: 'OpenAI', kind: 'openai', baseUrl: 'https://api.openai.com/v1', envKey: 'OPENAI_API_KEY', keyPrefix: 'sk-', defaultModel: 'gpt-4.1', signupUrl: 'https://platform.openai.com/api-keys'},
	{id: 'anthropic', label: 'Anthropic', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', envKey: 'ANTHROPIC_API_KEY', keyPrefix: 'sk-ant-', defaultModel: 'claude-sonnet-4-5', signupUrl: 'https://console.anthropic.com/settings/keys'},
	{id: 'openrouter', label: 'OpenRouter (grátis, 50 req/dia)', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', envKey: 'OPENROUTER_API_KEY', keyPrefix: 'sk-or-', defaultModel: 'nvidia/nemotron-3.5-super-vl:free', signupUrl: 'https://openrouter.ai/keys', freeNote: `${FREE_NOTE} Modelos com :free no nome: 20 req/min e 50 req/dia sem cartão (1.000/dia depois de uma recarga única de US$ 10).` },
	{id: 'venice', label: 'Venice AI', kind: 'openai', baseUrl: 'https://api.venice.ai/api/v1', envKey: 'VENICE_API_KEY', signupUrl: 'https://venice.ai/settings/api'},
	{id: 'groq', label: 'Groq (grátis, muito rápido)', kind: 'openai', baseUrl: 'https://api.groq.com/openai/v1', envKey: 'GROQ_API_KEY', keyPrefix: 'gsk_', defaultModel: 'openai/gpt-oss-120b', signupUrl: 'https://console.groq.com/keys', freeNote: `${FREE_NOTE} Sem cartão: cerca de 100–1.000 req/dia e 200 mil tokens/dia por modelo, com teto de 8 mil tokens/min (o limite exato aparece na tua conta).` },
	{id: 'nvidia', label: 'NVIDIA (grátis, GLM/Kimi/Nemotron)', kind: 'openai', baseUrl: 'https://integrate.api.nvidia.com/v1', envKey: 'NVIDIA_API_KEY', keyPrefix: 'nvapi-', defaultModel: 'z-ai/glm-5.3-flash', signupUrl: 'https://build.nvidia.com', freeNote: `${FREE_NOTE} Sem cartão, com limite de ritmo por modelo (a NVIDIA não publica o número).` },
	{id: 'deepseek', label: 'DeepSeek', kind: 'openai', baseUrl: 'https://api.deepseek.com/v1', envKey: 'DEEPSEEK_API_KEY', keyPrefix: 'sk-', defaultModel: 'deepseek-chat', signupUrl: 'https://platform.deepseek.com/api_keys'},
	{id: 'gemini', label: 'Google Gemini (grátis, AI Studio)', kind: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', envKey: 'GEMINI_API_KEY', defaultModel: 'gemini-3.8-flash', signupUrl: 'https://aistudio.google.com/apikey', freeNote: `${FREE_NOTE} Sem cartão, só conta Google; o limite diário aparece no AI Studio. No plano grátis o Google pode usar os prompts pra melhorar os produtos dele.` },
	// Free DeepSeek V4.1 Flash tiers (checked 2026-12-22): limits rotate, the model id must stay exact or it bills.
	{id: 'beavernet', label: 'BeaverNet (grátis, sem conta)', kind: 'openai', baseUrl: 'https://net.beaverai.org/v1', envKey: 'BEAVERNET_API_KEY', keyless: true, optionalKey: true, textToolsWhenKeyless: true, bearerNoneWhenKeyless: true, keyPrefix: 'bn-', defaultModel: 'blue/DeepSeek-V4.1-Flash', signupUrl: 'https://net.beaverai.org/account', freeNote: `${FREE_NOTE} Funciona sem conta e sem chave: é só conectar e usar. Sem chave o limite é menor e pode ter fila; uma chave bn- opcional aumenta o limite.`},
	{id: 'inferaft', label: 'Inferaft (grátis, 5M tokens/dia)', kind: 'openai', baseUrl: 'https://inferaft.com/v1', envKey: 'INFERAFT_API_KEY', defaultModel: 'deepseek-v4.1-flash', signupUrl: 'https://inferaft.com/signup', freeNote: `${FREE_NOTE} Grátis até 30/03/2027, sem cartão.`},
	{id: 'munito', label: 'Munito AI (grátis, 1M tokens/dia)', kind: 'openai', baseUrl: 'https://api.munito.ai/inference/v1', envKey: 'MUNITO_API_KEY', defaultModel: 'deepseek-ai/deepseek-v4.1-flash-1214', signupUrl: 'https://console.munito.ai/register', freeNote: `${FREE_NOTE} Pede telefone verificado; roda em capacidade sobrando, então pode demorar ou falhar em horário cheio.`},
	{id: 'orcarouter', label: 'OrcaRouter (grátis, 50 req/dia)', kind: 'openai', baseUrl: 'https://api.orcarouter.ai/v1', envKey: 'ORCAROUTER_API_KEY', defaultModel: 'deepseek/deepseek-v4.1-flash-1214-free', signupUrl: 'https://www.orcarouter.ai/register', freeNote: `${FREE_NOTE} Limite de 10 requisições por minuto sem recarga.`},
	{id: 'vaaya', label: 'Vaaya (grátis, 200 mil tokens/dia)', kind: 'openai', baseUrl: 'https://vaaya.ai/api/llm/v1', envKey: 'VAAYA_API_KEY', keyPrefix: 'vaaya_sk_', defaultModel: 'deepseek/deepseek-v4.1-flash:free', signupUrl: 'https://vaaya.ai/free-llm-api/key', freeNote: `${FREE_NOTE} A chave grátis pede conta do GitHub com 90+ dias.`},
	{id: 'ollama', label: 'Ollama (local)', kind: 'openai', baseUrl: 'http://localhost:11434/v1', keyless: true},
	{id: 'lmstudio', label: 'LM Studio (local)', kind: 'openai', baseUrl: 'http://localhost:1234/v1', keyless: true},
	{id: 'zai', label: 'Z.ai GLM (grátis, GLM-4.7-Flash)', kind: 'openai', baseUrl: 'https://api.z.ai/api/paas/v4', envKey: 'ZAI_API_KEY', defaultModel: 'glm-4.7-flash', signupUrl: 'https://z.ai/manage-apikey/apikey-list', freeNote: `${FREE_NOTE} GLM-4.7-Flash, GLM-4.5-Flash e GLM-4.6V-Flash (visão) são US$ 0 sem cartão; só esses três, os outros GLM cobram. Cria chave Standard, não a do Coding Plan.`},
	{id: 'sambanova', label: 'SambaNova (grátis, GLM-5.3)', kind: 'openai', baseUrl: 'https://api.sambanova.ai/v1', envKey: 'SAMBANOVA_API_KEY', defaultModel: 'GLM-5.3', signupUrl: 'https://cloud.sambanova.ai/apis', freeNote: `${FREE_NOTE} Sem cartão: 20 req/dia e 200 mil tokens/dia por modelo. Pouco, mas é o GLM-5.3 cheio.`},
	// More free tiers checked 2026-12-23: endpoints probed without a personal key
	// (public /models or the expected 401), limits from the providers' own pages.
	{id: 'kilo', label: 'Kilo Gateway (grátis, sem conta, 200 req/hora)', kind: 'openai', baseUrl: 'https://ai-gateway.kilo.ai/api/v1', envKey: 'KILO_API_KEY', keyless: true, optionalKey: true, defaultModel: 'kilo-auto/free', signupUrl: 'https://kilo.ai/gateway', freeNote: `${FREE_NOTE} Funciona sem conta e sem chave: modelos :free e o roteador kilo-auto/free, 200 requisições/hora por IP. O roteador pode cair em provedor que registra prompts pra treinar. Uma chave opcional só serve pros modelos pagos.`},
	{id: 'cohere', label: 'Cohere (grátis, 1.000 chamadas/mês)', kind: 'openai', baseUrl: 'https://api.cohere.ai/compatibility/v1', envKey: 'COHERE_API_KEY', defaultModel: 'command-a-plus-05-2026', signupUrl: 'https://dashboard.cohere.com/api-keys', freeNote: `${FREE_NOTE} Chave trial grátis sem cartão, criada na conta: 1.000 chamadas/mês no total e 20 req/min por modelo. Trial é pra teste e projeto pessoal, não pra uso comercial.`},
	{id: 'cloudflare', label: 'Cloudflare Workers AI (grátis, 10 mil Neurons/dia)', kind: 'openai', baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1', envKey: 'CLOUDFLARE_API_TOKEN', defaultModel: '@cf/openai/gpt-oss-120b', signupUrl: 'https://dash.cloudflare.com', freeNote: `${FREE_NOTE} Sem cartão: 10.000 Neurons/dia pra conta toda (reseta 00:00 UTC); alguns modelos são só do plano pago. Precisa de duas coisas do painel: cola aqui no formato ACCOUNT_ID:TOKEN (o Account ID fica em AI > Workers AI > REST API, junto do botão de criar o token).`},
	{id: 'siliconflow', label: 'SiliconFlow (grátis, modelos marcados free)', kind: 'openai', baseUrl: 'https://api.siliconflow.com/v1', envKey: 'SILICONFLOW_API_KEY', keyPrefix: 'sk-', defaultModel: 'deepseek-ai/DeepSeek-V4.1-Flash', signupUrl: 'https://cloud.siliconflow.com/account/ak', freeNote: `${FREE_NOTE} Conta com Google/GitHub, sem cartão. Só os modelos marcados free na página de preços são US$ 0 (limite fixo por modelo, não publicado); os outros descontam do saldo, então confere teu saldo antes e não ativa recarga automática.`},
	{id: 'llm7', label: 'LLM7.io (grátis, 100 mil tokens/dia)', kind: 'openai', baseUrl: 'https://api.llm7.io/v1', envKey: 'LLM7_API_KEY', defaultModel: 'gpt-oss:20b', signupUrl: 'https://dash.llm7.io', freeNote: `${FREE_NOTE} Token grátis no painel, sem cartão: 1 req/s, 60/min, 250/hora e 100 mil tokens/24h, só nos modelos turbo (gpt-oss:20b, gemma4:31b, mistral-Nemo). Modelo fora do turbo cobra do saldo.`},
	{id: 'custom', label: 'Outra API compatível com OpenAI', kind: 'openai', baseUrl: ''},
];

export type Config = {
	provider: string;
	model: string;
	mode: 'build' | 'plan';
	theme: string;
	/** Web UI appearance: follows the OS until the user picks one. */
	webTheme?: 'system' | 'light' | 'dark';
	/** User-chosen: approve everything that would ask (blocked commands still never run). */
	autoApprove?: boolean;
	/** TUI: keep long tool outputs expanded instead of one-line summaries. */
	toolOutputExpanded?: boolean;
	/** Custom endpoints added by the user, on top of PRESETS. */
	custom: ProviderSpec[];
	/** Context window per `provider::model`, learned from /models. */
	contexts: Record<string, number>;
	version?: number;
};

export const DEFAULT_CONFIG: Config = {provider: '', model: '', mode: 'build', theme: 'rune', webTheme: 'system', autoApprove: false, toolOutputExpanded: false, custom: [], contexts: {}};

const store = settingsStore<Config>('config.json', DEFAULT_CONFIG);

export const config = {
	get path() {
		return store.path;
	},
	read(): Config {
		const saved = store.read();
		// Version 1 saved its default theme on every write, so nobody actually picked "celestial".
		if ((saved.version ?? 1) < 2) return {...saved, theme: saved.theme === 'celestial' ? 'rune' : saved.theme, version: 2};
		return saved;
	},
	write(value: Config): void {
		store.write({...value, version: 2});
	},
};
const keys = secretStore<Record<string, string>>('keys.json');

export function allSpecs(cfg: Config = config.read()): ProviderSpec[] {
	const custom = cfg.custom.filter(spec => !PRESETS.some(preset => preset.id === spec.id));
	return [...PRESETS.filter(preset => preset.id !== 'custom'), ...custom];
}

export function findSpec(id: string, cfg: Config = config.read()): ProviderSpec | undefined {
	return allSpecs(cfg).find(spec => spec.id === id);
}

/** API keys never contain whitespace; a paste that wrapped or carried a line break must not break the key. */
export function cleanKey(key: string): string {
	return key.replace(/\s+/g, '');
}

export function saveKey(id: string, key: string): void {
	keys.write({...(keys.read() ?? {}), [id]: cleanKey(key)});
}

/** A warning sentence when the key does not look like this provider's, otherwise undefined. */
export function keyWarning(spec: ProviderSpec, key: string): string | undefined {
	const clean = cleanKey(key);
	if (!clean || clean.toLowerCase() === 'none') return undefined;
	if (!spec.keyPrefix || clean.startsWith(spec.keyPrefix)) return undefined;
	return `Essa chave não parece de ${spec.label}: as chaves de lá começam com "${spec.keyPrefix}". Se der erro 401, cole de novo com /connect.`;
}

export function removeKey(id: string): void {
	const all = {...(keys.read() ?? {})};
	delete all[id];
	keys.write(all);
}

/** Environment first, so a CI or a one-off shell can override without touching disk. */
export function resolveKey(spec: ProviderSpec): string | undefined {
	if (spec.envKey && process.env[spec.envKey]) return cleanKey(process.env[spec.envKey] ?? '');
	const saved = keys.read()?.[spec.id];
	return saved === undefined ? undefined : cleanKey(saved);
}

export function isConnected(spec: ProviderSpec): boolean {
	if (spec.kind === 'copilot') return Boolean(savedCopilotSession());
	if (spec.keyless) return true;
	return Boolean(resolveKey(spec));
}

export function connectedSpecs(cfg: Config = config.read()): ProviderSpec[] {
	// An optional-key provider (BeaverNet) is always usable, but listing its
	// whole catalog in /models before it is chosen would flood the picker.
	return allSpecs(cfg).filter(spec => isConnected(spec) && (!spec.optionalKey || cfg.provider === spec.id || Boolean(resolveKey(spec))));
}

/** Never throws for a missing key: the first request reports it in plain words. */
export function buildProvider(spec: ProviderSpec, fetchImpl: FetchLike = fetch): Provider {
	if (spec.kind === 'copilot') {
		return openAiProvider(
			spec.id,
			async () => {
				const session = await currentCopilot(new AbortController().signal, fetchImpl);
				if (!session) throw new Error('Você ainda não entrou no GitHub Copilot. Use /connect.');
				return {
					baseUrl: session.endpoint,
					headers: {Authorization: `Bearer ${session.copilotToken}`, ...COPILOT_HEADERS, 'openai-intent': 'conversation-panel'},
				};
			},
			fetchImpl,
			{streamUsage: true},
		);
	}

	const auth = async () => {
		const saved = resolveKey(spec);
		// BeaverNet keyless: empty or the literal "none" means no account. It
		// rejects native tool calls without a key (401 agent_needs_key), so the
		// provider falls back to tools written as text and parsed back here.
		const key = saved && saved.toLowerCase() !== 'none' ? saved : undefined;
		if (!key && !spec.keyless) throw new Error(`Falta a chave de ${spec.label}. Use /connect.`);
		// Cloudflare puts the account id in the URL, so its saved key is
		// "account_id:token" and the two halves split here.
		let baseUrl = spec.baseUrl;
		let bearer = key;
		if (baseUrl.includes('{account_id}')) {
			const [accountId, ...rest] = (key ?? '').split(':');
			if (!accountId || rest.length === 0) throw new Error(`A chave de ${spec.label} precisa vir no formato ACCOUNT_ID:TOKEN. Use /connect e cola de novo.`);
			baseUrl = baseUrl.replace('{account_id}', accountId);
			bearer = rest.join(':');
		}
		// Kilo's anonymous free pool rejects a Bearer none; BeaverNet asks for it.
		const headers: Record<string, string> =
			spec.kind === 'anthropic'
				? key ? {'x-api-key': key} : {}
				: bearer ? {Authorization: `Bearer ${bearer}`} : spec.bearerNoneWhenKeyless ? {Authorization: 'Bearer none'} : {};
		return {baseUrl, headers, textTools: Boolean(spec.textToolsWhenKeyless && !key)};
	};
	// Unknown servers may reject stream_options, so only the known presets ask for usage.
	const preset = PRESETS.some(item => item.id === spec.id);
	return spec.kind === 'anthropic' ? anthropicProvider(spec.id, auth, fetchImpl) : openAiProvider(spec.id, auth, fetchImpl, {streamUsage: preset});
}

export function contextFor(cfg: Config): number | undefined {
	return cfg.contexts?.[`${cfg.provider}::${cfg.model}`];
}

/** Hides everything but the last four characters, for showing a key back to its owner. */
export function maskKey(key: string): string {
	if (key.length <= 8) return '••••';
	return `${'•'.repeat(8)}${key.slice(-4)}`;
}
