import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {Box, measureElement, Text, useApp, useInput, useStdout, type DOMElement} from 'ink';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {runTurn, type AgentEvent} from './agent.js';
import {COMMANDS, findCommand, parseCommand, suggest, type Command} from './commands.js';
import {applyArguments, loadCustomCommands, promptHistory} from './customCommands.js';
import {writeClipboard} from './clipboard.js';
import {completeMention, expandMentions, gitBranch, listProjectFiles, matchFiles, mentionQuery} from './files.js';
import {exchangeCopilotToken, forgetCopilot, pollForGithubToken, saveCopilotSession, startDeviceFlow, type DeviceCode} from './providers/copilot.js';
import {
	allSpecs,
	buildProvider,
	config,
	connectedSpecs,
	contextFor,
	findSpec,
	isConnected,
	keyWarning,
	removeKey,
	saveKey,
	type Config,
	type ProviderSpec,
} from './registry.js';
import {deleteSession, exportMarkdown, listSessions, newSession, renameSession, saveSession, titleFrom, type Session} from './sessions.js';
import {readMemory, remember} from './memory.js';
import {allThemes, themeById, type Theme} from './themes.js';
import {findTool} from './tools.js';
import {checkForUpdate, performUpdate, planUpdate, installDir, type UpdateInfo} from './update.js';
import type {Message} from './types.js';
import {CorruptOutputError, RateLimitError} from './types.js';
import {BlockView, type Block, type NewBlock} from './ui/Blocks.js';
import {ApprovalBox, EXIT_BUTTON, Footer, Sidebar, StatusLine, Suggestions, WebPromptBox, type SuggestionItem} from './ui/Chrome.js';
import {formatTokens, homeColumnWidth, logoSizeFor, maskedUrl, relativeTime, relativeTo, SIDEBAR_MIN_COLUMNS, sidebarWidth} from './ui/fit.js';
import {Input} from './ui/Input.js';
import {Logo} from './ui/Logo.js';
import {Markdown} from './ui/Markdown.js';
import {Prompt} from './ui/Prompt.js';
import {Select, type Choice} from './ui/Select.js';
import {mouseClick, mouseWheel, useTerminalSize} from './ui/terminal.js';
import {buildExtraTools, ensureMcp, todoFor} from './extras.js';
import {openCheckpoints} from './checkpoint.js';
import {SessionCost} from './cost.js';
import {attachmentPlaceholder, describeAttachment, readImageFile, supportsVision, visionFallbackMessage, type ImageAttachment} from './vision.js';
import {renderMcpStatus} from './mcp.js';
import {pastaExiste, resolverPastaTrabalho} from './workdir.js';

export {VERSION} from './version.js';
import {VERSION} from './version.js';

export type ExitResult = {sessionId?: string};

type Overlay =
	| {kind: 'palette'}
	| {kind: 'connect'}
	| {kind: 'disconnect'}
	| {kind: 'models'; items: Choice[] | null}
	| {kind: 'sessions'}
	| {kind: 'themes'}
	| {kind: 'help'}
	| {kind: 'key'; spec: ProviderSpec}
	| {kind: 'custom'; step: 'url' | 'key'; url: string}
	| {kind: 'copilot'; device: DeviceCode | null}
	| {kind: 'approval'; name: string; summary: string; canAlways: boolean}
	| {kind: 'web'}
	| {kind: 'update'; info: UpdateInfo};

type Live = {text: string; thinking: string; tools: {callId: string; summary: string; output?: string}[]};
const EMPTY_LIVE: Live = {text: '', thinking: '', tools: []};


const MAX_BLOCKS = 300;
const LIVE_FRAME_MS = 60;
const COMPACT_AT = 0.8;
const RUNS_WHILE_BUSY = new Set(['themes', 'help', 'thinking', 'details', 'auto', 'export', 'copy', 'select', 'exit', 'memory', 'remember', 'rename', 'mcp', 'todo']);

const SHORTCUTS: [string, string][] = [
	['enter', 'enviar (durante uma resposta, entra na fila)'],
	['ctrl+j', 'nova linha'],
	['ctrl+v', 'colar'],
	['ctrl+s', 'selecionar texto com o mouse; esc volta'],
	['tab', 'alternar Construir / Planejar'],
	['ctrl+p', 'paleta de comandos'],
	['ctrl+g', 'atualizar o RUNE (quando houver aviso no topo)'],
	['↑ ↓', 'mensagens anteriores'],
	['PgUp PgDn', 'rolar a conversa (ou a roda do mouse)'],
	['shift+arrastar', 'selecionar texto para copiar'],
	['@arquivo', 'anexar um arquivo do projeto'],
	['@foto.png', 'anexar imagem (modelo com visão)'],
	['/image caminho', 'anexar imagem na próxima mensagem'],
	['!comando', 'rodar direto no terminal'],
	['esc', 'interromper o agente'],
	['ctrl+c', 'limpar o campo; vazio, sai'],
];

const TIPS = [
	'Digite @ para anexar um arquivo do projeto',
	'Comece com ! para rodar um comando no terminal',
	'tab alterna entre Construir e Planejar',
	'/themes troca o tema com prévia ao vivo',
	'/undo desfaz a última resposta e os arquivos que ela mudou',
	'ctrl+p mostra todos os comandos',
	'Crie seus comandos em .rune/commands/*.md',
	'/init cria um AGENTS.md para este projeto',
];

const INIT_PROMPT =
	'Analise este projeto (estrutura, como instalar, rodar e testar, convenções de código) e crie ou atualize o arquivo AGENTS.md na raiz com instruções curtas e práticas para agentes de código. Escreva em português.';

function slug(text: string): string {
	return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
}

/** Rebuilds what the screen shows from a saved conversation. */
export function blocksFromMessages(messages: Message[]): NewBlock[] {
	const shown: NewBlock[] = [];
	for (const message of messages) {
		if (message.role === 'user' && (message.content.trim() || message.images?.length)) {
			const base = message.content.split('\n\n<arquivo ')[0] ?? message.content;
			shown.push({kind: 'user', text: message.images?.length ? `${base}\n${attachmentPlaceholder(message.images)}`.trim() : base, mode: 'build', attached: []});
		}
		if (message.role !== 'assistant') continue;
		if (message.reasoning?.trim()) shown.push({kind: 'thinking', text: message.reasoning});
		if (message.content.trim()) shown.push({kind: 'assistant', text: message.content.trim()});
		for (const call of message.toolCalls ?? []) {
			let summary = call.name;
			try {
				summary = findTool(call.name)?.summarize(JSON.parse(call.arguments || '{}') as Record<string, unknown>) ?? call.name;
			} catch {
				// Keep the bare name.
			}
			shown.push({kind: 'tool', name: call.name, summary, status: 'done'});
		}
	}
	return shown;
}

type HomePanel = {title: string; rows: [string, string][]};

function HomePanels({theme, width, panels}: {theme: Theme; width: number; panels: HomePanel[]}) {
	return (
		<Box marginTop={2} width={width} flexDirection="row" gap={2}>
			{panels.map(panel => (
				<Box key={panel.title} flexGrow={1} flexBasis={0} minWidth={0} flexDirection="column" backgroundColor={theme.panel} paddingX={2} paddingY={1}>
					<Text bold color={theme.text}>
						{panel.title}
					</Text>
					{panel.rows.map(([keys, what]) => (
						<Text key={keys} wrap="truncate-end">
							<Text color={theme.primary}>{keys.padEnd(12)}</Text>
							<Text color={theme.muted}>{what}</Text>
						</Text>
					))}
				</Box>
			))}
		</Box>
	);
}

type Props = {cwd: string; initialSession?: Session; askWeb?: boolean; onOpenWeb?: () => Promise<string>};

export function App({cwd, initialSession, askWeb, onOpenWeb}: Props) {
	const {exit} = useApp();
	const {stdout} = useStdout();
	const {columns, rows} = useTerminalSize(stdout);

	const [cfg, setCfg] = useState<Config>(() => config.read());
	const [blocks, setBlocks] = useState<Block[]>([]);
	const [live, setLive] = useState<Live>(EMPTY_LIVE);
	const [value, setValue] = useState('');
	const [busy, setBusy] = useState(false);
	const [overlay, setOverlay] = useState<Overlay | null>(() => (askWeb ? {kind: 'web'} : null));
	const [pick, setPick] = useState(0);
	const [showThinking, setShowThinking] = useState(false); // reasoning stays folded until /thinking
	const [details, setDetails] = useState(Boolean(cfg.toolOutputExpanded));
	const [usage, setUsage] = useState({total: 0, context: 0, cost: ''});
	const [pendingImages, setPendingImages] = useState<ImageAttachment[]>([]);
	const sessionCost = useRef(new SessionCost());
	const [draft, setDraft] = useState('');
	const [scroll, setScroll] = useState(0);
	const [preview, setPreview] = useState<string | null>(null);
	const [auto, setAuto] = useState(Boolean(cfg.autoApprove));
	const [waitLabel, setWaitLabel] = useState<string | undefined>();
	const [branch, setBranch] = useState<string | undefined>();
	const [changed, setChanged] = useState<string[]>([]);
	const [tip] = useState(() => TIPS[Math.floor(Math.random() * TIPS.length)] ?? '');
	const [customs, setCustoms] = useState(() => loadCustomCommands(cwd));
	const [queued, setQueued] = useState<string[]>([]);
	const [queuePaused, setQueuePaused] = useState(false);
	const cooldowns = useRef(new Map<string, number>());
	const [selecting, setSelecting] = useState(false);
	const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
	const [updating, setUpdating] = useState(false);
	const selectionFrame = useRef<React.ReactNode>(null);
	const selectionMode = useRef(false);

	const theme = themeById(preview ?? cfg.theme);
	const history = useRef<Message[]>([]);
	const session = useRef<Session>(newSession(cwd));
	const nextId = useRef(1);
	const turn = useRef(0);
	const abort = useRef<AbortController | null>(null);
	const loginAbort = useRef<AbortController | null>(null);
	const approval = useRef<((answer: boolean) => void) | null>(null);
	const alwaysAllowed = useRef(new Set<string>());
	const autoRef = useRef(Boolean(cfg.autoApprove));
	const liveRef = useRef<Live>(EMPTY_LIVE);
	const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	const started = useRef(0);
	const lastPrompt = useRef('');
	const historyIndex = useRef(-1);
	const savedDraft = useRef('');
	const files = useRef<{at: number; list: string[]}>({at: 0, list: []});
	const viewport = useRef<DOMElement>(null);
	const content = useRef<DOMElement>(null);
	const metrics = useRef({viewport: 0, content: 0});
	const quitting = useRef(false);
	const showThinkingRef = useRef(showThinking);
	showThinkingRef.current = showThinking;

	const spec = findSpec(cfg.provider, cfg);
	const limit = contextFor(cfg);
	const home = blocks.length === 0 && !busy;
	const sidebar = columns >= SIDEBAR_MIN_COLUMNS;
	const customCommands: Command[] = useMemo(() => customs.map(item => ({name: item.name, hint: item.hint})), [customs]);
	// Every saved conversation is read and parsed from disk; do it once per opening, not on each redraw.
	const savedSessions = useMemo(() => (overlay?.kind === 'sessions' ? listSessions() : []), [overlay]);

	const mention = overlay ? undefined : mentionQuery(value);
	const mentionItems = useMemo(() => {
		if (mention === undefined) return [];
		if (Date.now() - files.current.at > 30_000) files.current = {at: Date.now(), list: listProjectFiles(cwd)};
		return matchFiles(files.current.list, mention);
	}, [mention, cwd]);
	const slashItems = overlay ? [] : suggest(value, customCommands);
	const suggestionItems: SuggestionItem[] =
		mentionItems.length > 0 ? mentionItems.map(file => ({label: file})) : slashItems.map(command => ({label: `/${command.name}`, hint: command.hint}));
	const active = Math.min(pick, Math.max(suggestionItems.length - 1, 0));

	useEffect(() => setPick(0), [value]);

	useEffect(() => {
		if (selectionMode.current === selecting) return;
		selectionMode.current = selecting;
		stdout.write(selecting ? '\u001b[?1000l\u001b[?1006l' : '\u001b[?1000h\u001b[?1006h');
	}, [selecting, stdout]);

	useEffect(() => {
		if (initialSession) reset(initialSession);
	}, []);

	useEffect(() => {
		if (busy) return;
		void gitBranch(cwd).then(setBranch);
	}, [busy, cwd]);

	// Update check runs in the background and stays silent offline or when current.
	useEffect(() => {
		let alive = true;
		void checkForUpdate(VERSION).then(info => {
			if (alive && info) setUpdateInfo(info);
		});
		return () => {
			alive = false;
		};
	}, []);

	// Keeps the view still while the user reads older lines and new ones arrive below.
	useEffect(() => {
		if (!viewport.current || !content.current) return;
		const viewHeight = measureElement(viewport.current).height;
		const contentHeight = measureElement(content.current).height;
		const grew = contentHeight - metrics.current.content;
		metrics.current = {viewport: viewHeight, content: contentHeight};
		const max = Math.max(0, contentHeight - viewHeight);
		if (scroll > 0 && grew > 0) setScroll(Math.min(scroll + grew, max));
		else if (scroll > max) setScroll(max);
	});

	const scrollBy = (delta: number) => {
		const max = Math.max(0, metrics.current.content - metrics.current.viewport);
		setScroll(current => Math.max(0, Math.min(current + delta, max)));
	};

	/** Streamed tokens arrive far faster than the screen can redraw, so `throttle` repaints at most once per LIVE_FRAME_MS. */
	const patchLive = (next: Live, throttle = false) => {
		liveRef.current = next;
		if (throttle && liveTimer.current) return;
		if (liveTimer.current) clearTimeout(liveTimer.current);
		liveTimer.current = null;
		if (!throttle) return setLive(next);
		liveTimer.current = setTimeout(() => {
			liveTimer.current = null;
			setLive(liveRef.current);
		}, LIVE_FRAME_MS);
	};

	const add = useCallback((block: NewBlock) => {
		setBlocks(current => [...current, {...block, id: nextId.current++, turn: turn.current} as Block]);
	}, []);

	const notice = useCallback((text: string, tone: 'info' | 'error' | 'ok' = 'info') => add({kind: 'notice', text, tone}), [add]);

	const update = (patch: Partial<Config>) => {
		setCfg(previous => {
			const next = {...previous, ...patch};
			config.write(next);
			return next;
		});
	};

	/** Streamed prose and reasoning become permanent blocks the moment a tool starts or the turn ends. */
	const flush = useCallback(() => {
		const current = liveRef.current;
		if (current.thinking.trim() && showThinkingRef.current) add({kind: 'thinking', text: current.thinking});
		if (current.text.trim()) add({kind: 'assistant', text: current.text.trim()});
		patchLive({...current, text: '', thinking: ''});
	}, [add]);

	const onEvent = useCallback(
		(event: AgentEvent) => {
			if (event.type === 'text') {setWaitLabel(undefined); patchLive({...liveRef.current, text: liveRef.current.text + event.text}, true);}
			else if (event.type === 'thinking') patchLive({...liveRef.current, thinking: liveRef.current.thinking + event.text}, true);
			else if (event.type === 'usage') {
				if (spec) sessionCost.current.add(cfg.model, spec.id, event.usage, {spec});
				setUsage(total => ({total: total.total + event.usage.input + event.usage.output, context: event.usage.input + event.usage.output, cost: sessionCost.current.label()}));
			}
			else if (event.type === 'todo' || event.type === 'notice') add({kind: 'notice', text: event.text, tone: 'info'});
			else if (event.type === 'waiting') {
				setWaitLabel(`esperando o provedor · ${event.seconds}s sem resposta (pode ser fila)`);
			}
			else if (event.type === 'retry') {
				if (/tentando de novo em/.test(event.reason)) setWaitLabel(event.reason.replace(/…$/, ''));
				else {
					patchLive({...liveRef.current, text: '', thinking: ''});
					add({kind: 'notice', text: event.reason, tone: 'error'});
				}
			}
			else {
				flush();
				if (event.status === 'running') {
					const tools = liveRef.current.tools.filter(tool => tool.callId !== event.id);
					patchLive({...liveRef.current, tools: [...tools, {callId: event.id, summary: event.summary, ...(event.output ? {output: event.output} : {})}]});
				} else {
					patchLive({...liveRef.current, tools: liveRef.current.tools.filter(tool => tool.callId !== event.id)});
					add({kind: 'tool', name: event.name, summary: event.summary, status: event.status, ...(event.output ? {output: event.output} : {})});
				}
			}
		},
		[add, flush, cfg.model, spec],
	);

	const save = () => {
		if (history.current.length > 0) saveSession({...session.current, messages: history.current});
	};

	/** What was already streamed when a turn stops early, so the next message keeps the context. */
	const partialAnswer = (): Message | undefined => {
		const text = liveRef.current.text.trim();
		return text ? {role: 'assistant', content: `${text}\n\n[resposta interrompida]`} : undefined;
	};

	/** Stops the turn; a pending approval is answered "no" so the agent can finish instead of waiting forever. */
	const interrupt = () => {
		abort.current?.abort();
		if (approval.current) {
			approval.current(false);
			approval.current = null;
			setOverlay(null);
		}
	};

	const quit = () => {
		quitting.current = true;
		const partial = partialAnswer();
		interrupt();
		loginAbort.current?.abort();
		if (partial) history.current = [...history.current, partial];
		save();
		exit(history.current.length > 0 ? {sessionId: session.current.id} : {});
	};

	function reset(loaded?: Session) {
		abort.current?.abort();
		history.current = loaded ? [...loaded.messages] : [];
		session.current = loaded ?? newSession(resolverPastaTrabalho(cwd).root);
		alwaysAllowed.current.clear();
		sessionCost.current = new SessionCost();
		setPendingImages([]);
		turn.current = 0;
		nextId.current = 1;
		setBlocks(blocksFromMessages(history.current).map(block => ({...block, id: nextId.current++, turn: 0}) as Block));
		patchLive(EMPTY_LIVE);
		setUsage({total: 0, context: 0, cost: ''});
		setChanged([]);
		setScroll(0);
		setCustoms(loadCustomCommands(resolverPastaTrabalho(session.current.cwd, cwd).root));
		// Resumed chat whose folder died: warn clearly, keep the history, and
		// point at the way out — sending recovers on its own, /pasta picks one.
		if (loaded && !pastaExiste(loaded.cwd)) {
			const resolvida = resolverPastaTrabalho(loaded.cwd, cwd);
			add({kind: 'notice', tone: 'error', text: resolvida.aviso ?? ''});
		}
	}

	const finishConnect = (connected: ProviderSpec) => {
		const keepModel = cfg.provider === connected.id && cfg.model;
		const model = keepModel ? cfg.model : (connected.defaultModel ?? '');
		const custom = cfg.custom.some(item => item.id === connected.id)
			? cfg.custom.map(item => item.id === connected.id ? connected : item)
			: connected.id.startsWith('custom-') ? [...cfg.custom, connected] : cfg.custom;
		const next = {...cfg, provider: connected.id, model, custom};
		setCfg(next);
		config.write(next);
		setOverlay(null);
		notice(`${connected.label} conectado.`, 'ok');
		if (!model) void openModels(connectedSpecs(next));
	};

	const loginCopilot = async (copilot: ProviderSpec) => {
		const controller = new AbortController();
		loginAbort.current = controller;
		setOverlay({kind: 'copilot', device: null});
		try {
			const device = await startDeviceFlow('github.com', controller.signal);
			void writeClipboard(device.userCode);
			setOverlay({kind: 'copilot', device});
			const githubToken = await pollForGithubToken('github.com', device, controller.signal);
			saveCopilotSession(await exchangeCopilotToken(githubToken, undefined, controller.signal));
			finishConnect(copilot);
		} catch (error) {
			if (controller.signal.aborted) return;
			setOverlay(null);
			notice(error instanceof Error ? error.message : String(error), 'error');
		} finally {
			loginAbort.current = null;
		}
	};

	async function openModels(connected = connectedSpecs(cfg)): Promise<void> {
		setOverlay({kind: 'models', items: null});
		const results = await Promise.allSettled(connected.map(async item => ({item, models: await buildProvider(item).listModels(AbortSignal.timeout(20_000))})));
		const items: Choice[] = [];
		const learned: Record<string, number> = {};
		results.forEach((result, index) => {
			const item = connected[index];
			if (!item) return;
			if (result.status === 'fulfilled') {
				for (const model of result.value.models) {
					if (model.context) learned[`${item.id}::${model.id}`] = model.context;
					const current = cfg.provider === item.id && cfg.model === model.id;
					const hint = [model.context ? formatTokens(model.context) : '', current ? 'atual' : ''].filter(Boolean).join(' · ');
					items.push({id: `${item.id}::${model.id}`, label: model.id, group: item.label, ...(hint ? {hint} : {})});
				}
			} else if (!item.keyless) {
				// A local server that is simply not running is normal, not worth a line in the list.
				const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
				items.push({id: `${item.id}::`, label: `erro: ${reason}`, group: item.label});
			}
		});
		setCfg(previous => {
			const next = {...previous, contexts: {...previous.contexts, ...learned}};
			config.write(next);
			return next;
		});
		setOverlay(current => (current?.kind === 'models' ? {kind: 'models', items} : current));
	}

	const canRequest = () => {
		const retryAt = cooldowns.current.get(cfg.provider) ?? 0;
		if (retryAt <= Date.now()) return true;
		notice(`Provedor em pausa por 429. Aguarde ${Math.ceil((retryAt - Date.now()) / 1000)}s ou escolha outro provedor com /models.`, 'error');
		return false;
	};

	const pauseOnLimit = (error: unknown) => {
		if (!(error instanceof RateLimitError)) return;
		cooldowns.current.set(cfg.provider, error.retryAt);
		setQueuePaused(true);
	};

	const compact = async (automatic = false) => {
		if (!spec || !cfg.model || history.current.length < 2) {
			if (!automatic) notice('Ainda não há o que resumir.');
			return;
		}
		if (!canRequest()) return;
		const controller = new AbortController();
		abort.current = controller;
		setBusy(true);
		started.current = Date.now();
		try {
			const transcript = history.current
				.filter(message => message.role === 'user' || (message.role === 'assistant' && message.content))
				.map(message => `${message.role === 'user' ? 'Usuário' : 'Assistente'}: ${message.content}`)
				.join('\n\n');
			const result = await buildProvider(spec).chat({
				model: cfg.model,
				messages: [
					{role: 'system', content: 'Resuma a conversa a seguir em tópicos curtos, preservando decisões, arquivos tocados e pendências.'},
					{role: 'user', content: transcript.slice(-120_000)},
				],
				tools: [],
				signal: controller.signal,
				onEvent: () => undefined,
			});
			history.current = [{role: 'user', content: `Resumo da conversa até aqui:\n${result.text}`}];
			setUsage(current => ({...current, context: 0}));
			save();
			notice(automatic ? 'O contexto estava quase cheio: resumi a conversa para continuar.' : 'Conversa resumida.', 'ok');
		} catch (error) {
			pauseOnLimit(error);
			notice(controller.signal.aborted ? 'Interrompido.' : error instanceof Error ? error.message : String(error), 'error');
		} finally {
			setBusy(false);
			abort.current = null;
		}
	};

	const undo = () => {
		const undone = openCheckpoints(session.current.id).undoLast();
		if (!undone) return notice('Nada para desfazer.');
		history.current = history.current.slice(0, undone.historyLength ?? history.current.length);
		setBlocks(blocksFromMessages(history.current).map(block => ({...block, id: nextId.current++, turn: 0}) as Block));
		setValue(undone.prompt ?? '');
		save();
		notice(undone.restored > 0 ? `Desfeito. ${undone.restored} arquivo(s) voltaram ao estado anterior.` : 'Desfeito.', 'ok');
	};

	const ask = async (shown: string, prompt?: string) => {
		if (!spec || !cfg.model || !isConnected(spec)) return notice('Conecte um provedor e escolha um modelo com /connect.', 'error');
		if (!canRequest()) return setValue(shown);
		if (limit && usage.context > limit * COMPACT_AT) {
			await compact(true);
			if (!canRequest()) return setValue(shown);
		}
		setQueuePaused(false);

		lastPrompt.current = shown;
		const resolvida = resolverPastaTrabalho(session.current.cwd || cwd, cwd);
		const root = resolvida.root;
		if (resolvida.morta) {
			session.current = {...session.current, cwd: root};
			notice(resolvida.aviso ?? '', 'error');
		}
		const {prompt: expanded, attached} = expandMentions(prompt ?? shown, root);
		const images: ImageAttachment[] = [...pendingImages];
		for (const match of shown.matchAll(/(?:^|\s)@([^\s]+\.(?:png|jpe?g|webp|gif))/gi)) {
			try {
				images.push(readImageFile(match[1] ?? '', {root}));
			} catch (error) {
				notice(error instanceof Error ? error.message : String(error), 'error');
			}
		}
		setPendingImages([]);
		if (images.length > 0 && !supportsVision(cfg.model, {providerId: spec.id, spec})) {
			notice(visionFallbackMessage(cfg.model, {providerId: spec.id, spec}));
		}
		turn.current += 1;
		const checkpoints = openCheckpoints(session.current.id, {onWarn: message => notice(message, 'error')});
		const checkpointTurn = checkpoints.beginTurn({prompt: shown, historyLength: history.current.length});
		add({kind: 'user', text: images.length ? `${shown}\n${attachmentPlaceholder(images)}` : shown, mode: cfg.mode, attached});
		setScroll(0);

		const userMessage: Message = {role: 'user', content: expanded, ...(images.length ? {images} : {})};
		// Saved before the model answers: an interruption or a closed window keeps what was asked.
		history.current = [...history.current, userMessage];
		save();
		const controller = new AbortController();
		abort.current = controller;
		started.current = Date.now();
		setBusy(true);
		patchLive(EMPTY_LIVE);

		const provider = buildProvider(spec);
		const onBeforeWrite = (path: string) => {
			void checkpoints.beforeWrite(path, checkpointTurn.id);
			const shownPath = relativeTo(cwd, path);
			setChanged(current => (current.includes(shownPath) ? current : [...current, shownPath]));
		};
		const approve = (request: {name: string; summary: string; perigo?: string; foraDaPasta?: boolean}): Promise<boolean> =>
			// Auto-approve (/auto) is the user's switch and approves everything
			// that would ask — bash, outside paths, secrets, confirmable danger.
			// Blocked commands never reach here. "Sempre permitir" per tool stays
			// narrower: never bash, danger, or outside paths.
			autoRef.current || (!request.perigo && !request.foraDaPasta && request.name !== 'bash' && alwaysAllowed.current.has(request.name))
				? Promise.resolve(true)
				: new Promise<boolean>(resolve => {
						approval.current = resolve;
						setOverlay({
							kind: 'approval',
							name: request.name,
							summary: request.perigo ? `[!] ${request.perigo}\n${request.summary}` : request.summary,
							canAlways: !request.perigo && !request.foraDaPasta && request.name !== 'bash',
						});
					});
		try {
			const extras = await buildExtraTools({
				sessionId: session.current.id, provider, model: cfg.model, mode: cfg.mode, root,
				signal: controller.signal, approve, onEvent, onBeforeWrite,
			});
			await runTurn({
				extraTools: extras.tools,
				provider,
				model: cfg.model,
				mode: cfg.mode,
				history: history.current,
				root,
				fallbackRoot: cwd,
				onRootChange: novaPasta => {
					session.current = {...session.current, cwd: novaPasta};
					save();
				},
				signal: controller.signal,
				onEvent,
				onMessage: message => {
					history.current = [...history.current, message];
					save();
				},
				onBeforeWrite,
				approve,
			});
		} catch (error) {
			const corrupted = error instanceof CorruptOutputError;
			pauseOnLimit(error);
			if (corrupted) patchLive({...liveRef.current, text: '', thinking: ''});
			const partial = quitting.current || corrupted ? undefined : partialAnswer();
			if (partial) history.current = [...history.current, partial];
			if (!controller.signal.aborted) notice(error instanceof Error ? error.message : String(error), 'error');
		} finally {
			flush();
			patchLive(EMPTY_LIVE);
			add({kind: 'turn', mode: cfg.mode, model: cfg.model, seconds: (Date.now() - started.current) / 1000, interrupted: controller.signal.aborted});
			setBusy(false);
			abort.current = null;
			save();
		}
	};

	const runShell = async (command: string) => {
		const bash = findTool('bash');
		if (!command.trim() || !bash) return;
		turn.current += 1;
		const controller = new AbortController();
		abort.current = controller;
		started.current = Date.now();
		setBusy(true);
		setScroll(0);
		patchLive({...EMPTY_LIVE, tools: [{callId: 'shell', summary: `$ ${command}`}]});
		try {
			const resolvida = resolverPastaTrabalho(session.current.cwd || cwd, cwd);
			if (resolvida.morta) {
				session.current = {...session.current, cwd: resolvida.root};
				notice(resolvida.aviso ?? '', 'error');
				save();
			}
			const output = await bash.run({command}, resolvida.root, controller.signal);
			add({kind: 'tool', name: 'bash', summary: `$ ${command}`, status: 'done', output});
			history.current = [...history.current, {role: 'user', content: `Executei no terminal: \`${command}\`\n\nSaída:\n\`\`\`\n${output}\n\`\`\``}];
			save();
		} finally {
			patchLive(EMPTY_LIVE);
			setBusy(false);
			abort.current = null;
		}
	};

	const startUpdate = async () => {
		if (updating) return notice('A atualização já está rodando.');
		let info = updateInfo;
		if (!info) {
			notice('Procurando atualização no GitHub…');
			info = await checkForUpdate(VERSION);
			if (info) setUpdateInfo(info);
		}
		if (!info) return notice(`O RUNE já está na versão mais nova (v${VERSION}).`, 'ok');
		setOverlay({kind: 'update', info});
	};

	const doUpdate = async (info: UpdateInfo) => {
		setOverlay(null);
		setUpdating(true);
		notice(`Atualizando o RUNE para v${info.version}…`);
		try {
			await performUpdate(info, {onProgress: line => notice(line)});
			setUpdateInfo(null);
			notice('Atualização instalada. Fecha e abre o RUNE de novo pra usar a nova versão.', 'ok');
		} catch (error) {
			notice(`A atualização falhou: ${error instanceof Error ? error.message : String(error)}`, 'error');
		} finally {
			setUpdating(false);
		}
	};

	const runCommand = (text: string) => {
		const {name, args} = parseCommand(text);
		const command = findCommand(name, customCommands) ?? suggest(`/${name}`, customCommands)[0];
		setValue('');
		if (!command) return notice(`Comando desconhecido: /${name}. Digite /help.`, 'error');
		const custom = customs.find(item => item.name === command.name);
		if (custom && !COMMANDS.some(builtin => builtin.name === command.name)) return void ask(text, applyArguments(custom.template, args));
		switch (command.name) {
			case 'connect':
				return setOverlay({kind: 'connect'});
			case 'disconnect':
				return setOverlay({kind: 'disconnect'});
			case 'models':
				return connectedSpecs(cfg).length === 0 ? notice('Nenhum provedor conectado. Use /connect.', 'error') : void openModels();
			case 'sessions':
				return setOverlay({kind: 'sessions'});
			case 'themes':
				allThemes(true);
				return setOverlay({kind: 'themes'});
			case 'help':
				return setOverlay({kind: 'help'});
			case 'copy': {
				const last = [...history.current].reverse().find(message => message.role === 'assistant' && message.content.trim());
				if (!last) return notice('Ainda não há resposta para copiar.');
				void writeClipboard(last.content).then(ok => notice(ok ? 'Última resposta copiada.' : 'Não consegui acessar a área de transferência.', ok ? 'ok' : 'error'));
				return;
			}
			case 'select':
				return setSelecting(current => !current);
			case 'thinking':
				setShowThinking(current => !current);
				return notice(`Raciocínio ${showThinking ? 'oculto' : 'visível'}.`);
			case 'details': {
				const next = !details;
				setDetails(next);
				const saved = config.read();
				saved.toolOutputExpanded = next;
				config.write(saved);
				return notice(next ? 'Saída das ferramentas expandida (preferência lembrada).' : 'Saída longa das ferramentas recolhida em uma linha (preferência lembrada).');
			}
			case 'auto': {
				autoRef.current = !autoRef.current;
				setAuto(autoRef.current);
				const saved = config.read();
				saved.autoApprove = autoRef.current;
				config.write(saved);
				return notice(autoRef.current
					? 'Autoaprovar LIGADO: o RUNE aprova tudo sem perguntar — comandos, arquivos fora da pasta e segredos. Só comando bloqueado de vez não roda. /auto desliga.'
					: 'Autoaprovar desligado: volta a pedir aprovação.', autoRef.current ? 'info' : 'ok');
			}
			case 'new':
				return reset();
			case 'undo':
				return undo();
			case 'init':
				if (cfg.mode === 'plan') return notice('O /init grava o AGENTS.md: mude para Construir com tab.', 'error');
				return void ask('/init', INIT_PROMPT);
			case 'compact':
				return void compact();
			case 'export': {
				if (history.current.length === 0) return notice('Nada para exportar.');
				const pastaExport = resolverPastaTrabalho(session.current.cwd || cwd, cwd).root;
				const file = join(pastaExport, `rune-${session.current.id.slice(0, 19)}.md`);
				mkdirSync(pastaExport, {recursive: true});
				writeFileSync(file, exportMarkdown({...session.current, messages: history.current}), 'utf8');
				return notice(`Exportado: ${file}`, 'ok');
			}
			case 'update':
				return void startUpdate();
			case 'rename': {
				if (!args.trim()) return notice('Uso: /rename <título novo>');
				session.current = {...session.current, customTitle: args.trim()};
				if (history.current.length > 0) renameSession(session.current.id, args.trim());
				return notice(`Conversa renomeada: ${args.trim()}`, 'ok');
			}
			case 'remember': {
				try {
					return notice(`Guardado na memória: ${remember(args)}`, 'ok');
				} catch (error) {
					return notice(error instanceof Error ? error.message : String(error), 'error');
				}
			}
			case 'memory': {
				const memory = readMemory();
				return notice(memory ? `O que eu lembro:\n${memory}` : 'Ainda não guardei nada. Usa /remember <texto>.');
			}
			case 'retry':
				return lastPrompt.current ? void ask(lastPrompt.current) : notice('Ainda não há mensagem pra repetir.');
			case 'mcp': {
				void (async () => {
					const manager = await ensureMcp(resolverPastaTrabalho(session.current.cwd || cwd, cwd).root);
					const [action = 'list', name = ''] = args.trim().split(/\s+/);
					try {
						if (action === 'off') await manager.disable(name);
						else if (action === 'on') { manager.enable(name); await manager.connect(name); }
						else if (action === 'reload') { manager.reload(); await manager.connectAll(); }
						notice(renderMcpStatus(manager));
					} catch (error) {
						notice(error instanceof Error ? error.message : String(error), 'error');
					}
				})();
				return;
			}
			case 'todo': {
				const todo = todoFor(session.current.id);
				if (args.trim() === 'clear') todo.clear();
				return notice(todo.render());
			}
			case 'image': {
				if (!args.trim()) return notice('Uso: /image <caminho da imagem>', 'error');
				if (spec && cfg.model && !supportsVision(cfg.model, {providerId: spec.id, spec})) {
					notice(visionFallbackMessage(cfg.model, {providerId: spec.id, spec}));
				}
				try {
					const image = readImageFile(args.trim(), {root: resolverPastaTrabalho(session.current.cwd || cwd, cwd).root});
					setPendingImages(current => [...current, image].slice(-8));
					return notice(`Imagem anexada pra próxima mensagem: ${describeAttachment(image)}`, 'ok');
				} catch (error) {
					return notice(error instanceof Error ? error.message : String(error), 'error');
				}
			}
			case 'pasta': {
				const destino = args.trim();
				if (!destino) return notice(`Pasta desta conversa: ${session.current.cwd}${pastaExiste(session.current.cwd) ? '' : ' (não existe mais — manda uma mensagem que eu recupero, ou usa /pasta <caminho>)'}`, pastaExiste(session.current.cwd) ? 'info' : 'error');
				if (!pastaExiste(destino)) return notice(`Essa pasta não existe: ${destino}. Confere o caminho e tenta de novo.`, 'error');
				session.current = {...session.current, cwd: destino};
				setCustoms(loadCustomCommands(destino));
				save();
				return notice(`Pasta de trabalho trocada pra ${destino} — histórico mantido.`, 'ok');
			}
			case 'exit':
				return quit();
		}
	};

	/** Typed or picked from a dialog: model commands wait their turn while busy, screen-only ones run now. */
	const queueOrDispatch = (text: string) => {
		const command = text.startsWith('/') ? findCommand(parseCommand(text).name, customCommands)?.name : undefined;
		if (busy && !(command && RUNS_WHILE_BUSY.has(command))) return setQueued(current => [...current, text]);
		dispatch(text);
	};

	const dispatch = (text: string) => {
		if (text.startsWith('/')) return runCommand(text);
		if (text.startsWith('!')) return void runShell(text.slice(1).trim());
		void ask(text);
	};

	const send = (raw: string) => {
		if (mentionItems.length > 0) {
			const file = mentionItems[active];
			if (file) return setValue(completeMention(value, file));
		}
		const text = raw.trim();
		if (!text) return;
		promptHistory.push(text);
		historyIndex.current = -1;
		setValue('');
		let resolved = text;
		if (text.startsWith('/')) {
			const picked = slashItems[active];
			if (!findCommand(parseCommand(text).name, customCommands) && picked) resolved = `/${picked.name}`;
		}
		queueOrDispatch(resolved);
	};

	useEffect(() => {
		if (busy || queuePaused || queued.length === 0) return;
		const [next, ...rest] = queued;
		setQueued(rest);
		if (next) dispatch(next);
	}, [busy, queuePaused, queued]);

	const answerApproval = (answer: boolean, scope?: 'tool' | 'all') => {
		const current = overlay;
		if (current?.kind === 'approval' && scope === 'tool' && current.canAlways) alwaysAllowed.current.add(current.name);
		if (scope === 'all' && current?.kind === 'approval') {
			autoRef.current = true;
			setAuto(true);
			const saved = config.read();
			saved.autoApprove = true;
			config.write(saved);
		}
		setOverlay(null);
		approval.current?.(answer);
		approval.current = null;
	};

	const closeOverlay = () => {
		if (overlay?.kind === 'copilot') loginAbort.current?.abort();
		setPreview(null);
		setOverlay(null);
	};

	const browseHistory = (direction: 1 | -1) => {
		const items = promptHistory.read();
		const next = historyIndex.current + direction;
		if (next < -1 || next >= items.length) return;
		if (historyIndex.current === -1) savedDraft.current = value;
		historyIndex.current = next;
		setValue(next === -1 ? savedDraft.current : (items[items.length - 1 - next] ?? ''));
	};

	useInput((input, key) => {
		if (key.ctrl && input === 's' && !overlay) return setSelecting(current => !current);
		if (selecting) {
			if (key.escape || (key.ctrl && input === 'c')) setSelecting(false);
			else if (key.ctrl && input === 'd') quit();
			return;
		}
		const wheel = mouseWheel(input);
		if (wheel !== undefined) {
			if (!home && !overlay) scrollBy(wheel * 3);
			return;
		}
		const click = mouseClick(input);
		if (click) {
			// The update banner is the top row.
			if (updateInfo && !overlay && click.y === 1) return void startUpdate();
			// The exit button is the last thing on the bottom row.
			if (click.y >= rows && click.x > columns - EXIT_BUTTON.length - 1) quit();
			return;
		}
		if (key.ctrl && input === 'c') {
			if (busy) return interrupt();
			if (overlay && overlay.kind !== 'approval') return closeOverlay();
			if (value) return setValue('');
			return quit();
		}
		if (key.ctrl && input === 'd' && !value && !overlay) return quit();
		if (overlay?.kind === 'approval') return;
		if (key.escape) {
			if (overlay) return closeOverlay();
			if (busy) interrupt();
			return;
		}
		if (overlay) return;
		if (key.ctrl && input === 'g' && updateInfo) return void startUpdate();
		if (key.ctrl && input === 'p') return setOverlay({kind: 'palette'});
		if (key.pageUp) return scrollBy(Math.max(metrics.current.viewport - 2, 1));
		if (key.pageDown) return scrollBy(-Math.max(metrics.current.viewport - 2, 1));
		if (key.home && !value) return scrollBy(Number.MAX_SAFE_INTEGER);
		if (key.end && !value) return setScroll(0);
		if (key.tab) {
			const mentioned = mentionItems[active];
			if (mentioned) return setValue(completeMention(value, mentioned));
			const command = slashItems[active];
			if (command) return setValue(`/${command.name} `);
			return update({mode: cfg.mode === 'build' ? 'plan' : 'build'});
		}
		if (suggestionItems.length > 0 && key.upArrow) return setPick((active - 1 + suggestionItems.length) % suggestionItems.length);
		if (suggestionItems.length > 0 && key.downArrow) return setPick((active + 1) % suggestionItems.length);
		if (!value.includes('\n') && key.upArrow) return browseHistory(1);
		if (!value.includes('\n') && key.downArrow) return browseHistory(-1);
	});

	const renderOverlay = () => {
		if (!overlay) return null;
		// Dialogs must fit under the compact logo and above the footer, whatever the window height.
		const dialog = {theme, onCancel: closeOverlay, rows: Math.max(3, Math.min(18, rows - 10))};
		switch (overlay.kind) {
			case 'palette':
				return (
					<Select
						{...dialog}
						title="Comandos"
						choices={[
							...suggest('/', customCommands).map(command => ({id: command.name, label: `/${command.name}`, hint: command.hint})),
							{id: '#mode', label: 'Alternar Construir / Planejar', hint: 'tab'},
						]}
						onPick={choice => {
							setOverlay(null);
							if (choice.id === '#mode') return update({mode: cfg.mode === 'build' ? 'plan' : 'build'});
							queueOrDispatch(`/${choice.id}`);
						}}
					/>
				);
			case 'connect':
				return (
					<Select
						{...dialog}
						title="Conectar provedor"
						choices={[
							...allSpecs(cfg).map(item => ({id: item.id, label: item.label, hint: item.optionalKey ? 'sem conta' : item.keyless ? 'local' : isConnected(item) ? 'conectado' : ''})),
							{id: 'custom', label: 'Outra API compatível com OpenAI', hint: 'URL + chave'},
						]}
						onPick={choice => {
							if (choice.id === 'custom') return setOverlay({kind: 'custom', step: 'url', url: ''});
							const picked = findSpec(choice.id, cfg);
							if (!picked) return;
							if (picked.kind === 'copilot') return void loginCopilot(picked);
							if (picked.keyless && !picked.optionalKey) return finishConnect(picked);
							setDraft('');
							setOverlay({kind: 'key', spec: picked});
						}}
					/>
				);
			case 'disconnect':
				return (
					<Select
						{...dialog}
						title="Desconectar"
						choices={allSpecs(cfg)
							.filter(isConnected)
							.filter(item => !item.keyless)
							.map(item => ({id: item.id, label: item.label}))}
						empty="Nada conectado."
						onPick={choice => {
							if (choice.id === 'copilot') forgetCopilot();
							else removeKey(choice.id);
							if (cfg.provider === choice.id) update({provider: '', model: ''});
							setOverlay(null);
							notice('Credenciais removidas.', 'ok');
						}}
					/>
				);
			case 'models':
				return overlay.items === null ? (
					<Box backgroundColor={theme.panel} paddingX={2} paddingY={1}>
						<Text color={theme.muted}>Buscando modelos…</Text>
					</Box>
				) : (
					<Select
						{...dialog}
						title="Modelos"
						choices={overlay.items}
						initial={`${cfg.provider}::${cfg.model}`}
						empty="Nenhum modelo encontrado."
						onPick={choice => {
							const [provider = '', model = ''] = choice.id.split('::');
							if (!model) return;
							update({provider, model});
							setOverlay(null);
							notice(`Modelo: ${model}`, 'ok');
						}}
					/>
				);
			case 'sessions':
				return (
					<Select
						{...dialog}
						title="Conversas"
						choices={savedSessions.map(item => ({id: item.id, label: item.title, hint: `${relativeTime(item.updatedAt)} · ${item.messages.filter(message => message.role === 'user').length} msgs`}))}
						empty="Nenhuma conversa salva."
						onDelete={choice => {
							deleteSession(choice.id);
							if (choice.id === session.current.id) reset();
							setOverlay({kind: 'sessions'});
						}}
						onPick={choice => {
							const loaded = savedSessions.find(item => item.id === choice.id);
							setOverlay(null);
							if (loaded) reset(loaded);
						}}
					/>
				);
			case 'themes':
				return (
					<Select
						{...dialog}
						title="Temas"
						initial={cfg.theme}
						choices={allThemes().map(item => ({id: item.id, label: item.label, hint: item.id === cfg.theme ? 'atual' : ''}))}
						onHighlight={choice => setPreview(choice.id)}
						onPick={choice => {
							update({theme: choice.id});
							setPreview(null);
							setOverlay(null);
						}}
					/>
				);
			case 'help':
				return (
					<Select
						{...dialog}
						title="Ajuda"
						choices={[
							...SHORTCUTS.map(([keys, what], index) => ({id: `#${index}`, label: keys, hint: what, group: 'Atalhos'})),
							...suggest('/', customCommands).map(command => ({id: command.name, label: `/${command.name}`, hint: command.hint, group: 'Comandos'})),
						]}
						onPick={choice => {
							if (choice.id.startsWith('#')) return;
							setOverlay(null);
							queueOrDispatch(`/${choice.id}`);
						}}
					/>
				);
			case 'key':
				return (
					<Box flexDirection="column" backgroundColor={theme.panel} paddingX={2} paddingY={1}>
						<Text bold color={theme.text}>
							Chave de {overlay.spec.label}
						</Text>
						<Text color={theme.muted}>
							{overlay.spec.optionalKey
							? 'Chave opcional: aperta enter vazio pra usar sem conta. Uma chave opcional só aumenta o limite.'
							: `Cole a chave. Ela fica criptografada neste computador${overlay.spec.envKey ? ` (ou use a variável ${overlay.spec.envKey})` : ''}.`}
						</Text>
						{overlay.spec.freeNote ? <Text color={theme.muted}>{overlay.spec.freeNote}</Text> : null}
						{overlay.spec.signupUrl ? <Text color={theme.muted}>Pega tua chave grátis em {overlay.spec.signupUrl} e cola aqui.</Text> : null}
						<Box marginY={1} backgroundColor={theme.element} paddingX={1}>
							<Input
								mask
								value={draft}
								onChange={setDraft}
								dim={theme.muted}
								color={theme.text}
								placeholder="cole aqui"
								onSubmit={text => {
									const clean = text.trim();
									if (!clean && !overlay.spec.optionalKey) return;
									if (clean && clean.toLowerCase() !== 'none') saveKey(overlay.spec.id, text);
									else if (overlay.spec.optionalKey) removeKey(overlay.spec.id);
									setDraft('');
									finishConnect(overlay.spec);
									const warning = clean && clean.toLowerCase() !== 'none' ? keyWarning(overlay.spec, text) : undefined;
									if (warning) notice(warning, 'error');
								}}
							/>
						</Box>
						<Text color={theme.muted}>{overlay.spec.optionalKey ? 'enter vazio = sem conta · esc cancelar' : 'enter salvar · esc cancelar'}</Text>
					</Box>
				);
			case 'custom':
				return (
					<Box flexDirection="column" backgroundColor={theme.panel} paddingX={2} paddingY={1}>
						<Text bold color={theme.text}>
							{overlay.step === 'url' ? 'Endereço da API' : 'Chave (opcional)'}
						</Text>
						<Text color={theme.muted}>
							{overlay.step === 'url' ? 'Ex.: https://meu-servidor.com/v1 (precisa ser compatível com OpenAI)' : `Para ${overlay.url}. Deixe vazio se não precisa.`}
						</Text>
						<Box marginY={1} backgroundColor={theme.element} paddingX={1}>
							<Input
								mask={overlay.step === 'key'}
								value={draft}
								onChange={setDraft}
								dim={theme.muted}
								color={theme.text}
								placeholder={overlay.step === 'url' ? 'https://…' : 'chave'}
								onSubmit={text => {
									if (overlay.step === 'url') {
										try {
											const url = new URL(text.trim());
											if (!/^https?:$/.test(url.protocol)) throw new Error('protocolo');
											setDraft('');
											return setOverlay({kind: 'custom', step: 'key', url: text.trim().replace(/\/+$/, '')});
										} catch {
											return notice('Endereço inválido. Use http:// ou https://.', 'error');
										}
									}
									const host = new URL(overlay.url).host;
									const custom: ProviderSpec = {id: `custom-${slug(host)}`, label: host, kind: 'openai', baseUrl: overlay.url, keyless: !text.trim()};
									if (text.trim()) saveKey(custom.id, text);
									update({custom: [...cfg.custom.filter(item => item.id !== custom.id), custom]});
									setDraft('');
									finishConnect(custom);
								}}
							/>
						</Box>
						<Text color={theme.muted}>enter continuar · esc cancelar</Text>
					</Box>
				);
			case 'copilot':
				return (
					<Box flexDirection="column" backgroundColor={theme.panel} paddingX={2} paddingY={1}>
						<Text bold color={theme.text}>
							GitHub Copilot
						</Text>
						{overlay.device ? (
							<>
								<Text color={theme.text}>1. Abra {overlay.device.verificationUri}</Text>
								<Text color={theme.text}>
									2. Digite o código:{' '}
									<Text bold color={theme.primary}>
										{overlay.device.userCode}
									</Text>
									<Text color={theme.muted}> (já copiado: é só colar)</Text>
								</Text>
								<Text color={theme.muted}>Aguardando você autorizar… (esc cancela)</Text>
							</>
						) : (
							<Text color={theme.muted}>Pedindo um código ao GitHub…</Text>
						)}
					</Box>
				);
			case 'web':
				return (
					<WebPromptBox
						theme={theme}
						onAnswer={open => {
							setOverlay(null);
							if (!open || !onOpenWeb) return;
							void onOpenWeb()
								.then(url => notice(`Versão web aberta no navegador: ${maskedUrl(url)} (o link com token fica só no navegador)`, 'ok'))
								.catch((error: unknown) => notice(error instanceof Error ? error.message : String(error), 'error'));
						}}
					/>
				);
			case 'approval':
				return <ApprovalBox theme={theme} name={overlay.name} summary={overlay.summary} canAlways={overlay.canAlways} onAnswer={answerApproval} />;
			case 'update': {
				const plan = planUpdate(installDir());
				const summary = [
					`Atualizar o RUNE de v${VERSION} para v${overlay.info.version}?`,
					'',
					'O que vai acontecer:',
					...plan.steps.map((step, index) => `${index + 1}. ${step}`),
					'',
					'Tuas chaves, conversas e configurações em ~/.rune não são tocadas.',
					'No fim, fecha e abre o RUNE de novo.',
				].join('\n');
				return <ApprovalBox theme={theme} name="update" summary={summary} canAlways={false} onAnswer={answer => (answer ? void doUpdate(overlay.info) : setOverlay(null))} />;
			}
		}
	};

	const prompt = (
		<>
			{pendingImages.length > 0 ? (
				<Text color={theme.muted}>[imagem] {pendingImages.map(image => describeAttachment(image)).join(' · ')} — vai na próxima mensagem</Text>
			) : null}
			<Prompt
			theme={theme}
			value={value}
			onChange={setValue}
			onSubmit={send}
			mode={cfg.mode}
			model={spec && cfg.model ? cfg.model : ''}
			provider={spec?.label ?? ''}
			busy={busy}
			columns={columns}
			focus={!overlay && !selecting}
			/>
		</>
	);
	// Ink wraps a Box in a context provider only while it has a background, so toggling it would remount
	// the whole screen (losing dialog and input state); "none" is a truthy value Ink leaves uncoloured.
	const background = {backgroundColor: theme.bg ?? 'none'};
	const promptWidth = homeColumnWidth(columns, sidebar);
	const suggestionMax = rows >= 30 ? 8 : 5;
	const showPanels = !overlay && suggestionItems.length === 0 && rows >= 32 && promptWidth >= 64;
	const sidebarBox = sidebar ? (
		<Sidebar
			theme={theme}
			title={titleFrom(history.current)}
			context={usage.context}
			limit={limit}
			total={usage.total}
			cost={usage.cost || undefined}
			model={spec && cfg.model ? cfg.model : ''}
			provider={spec?.label ?? ''}
			mode={cfg.mode}
			auto={auto}
			files={changed}
			branch={branch}
			version={VERSION}
			columns={columns}
			rows={rows}
		/>
	) : null;
	const hidden = Math.max(0, blocks.length - MAX_BLOCKS);
	const runningTool = live.tools.at(-1)?.summary;

	const screen = (
		<Box width={columns} height={Math.max(rows - 1, 8)} flexDirection="column" overflow="hidden" {...background}>
			{updateInfo ? (
				<Box backgroundColor={theme.primary} paddingX={1} flexShrink={0}>
					<Text color={theme.panel} bold wrap="truncate-end">
						↑ Nova atualização disponível: v{updateInfo.version} (atual v{VERSION}) — clique, ctrl+g ou /update [ Atualizar ]
					</Text>
				</Box>
			) : null}
			{home ? (
				<Box flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} flexDirection="row">
					<Box flexGrow={1} minWidth={0} flexDirection="column" alignItems="center" justifyContent={showPanels ? 'space-between' : 'center'} paddingX={2} paddingY={showPanels ? 2 : 0}>
						<Logo theme={theme} columns={columns - (sidebar ? sidebarWidth(columns) : 0)} size={overlay ? 'mini' : logoSizeFor(rows)} />
						<Box marginTop={1} width={promptWidth} flexDirection="column">
							{overlay ? (
								renderOverlay()
							) : (
								<>
									{prompt}
									<Suggestions theme={theme} items={suggestionItems} active={active} maxItems={suggestionMax} />
									<Box justifyContent="flex-end" marginTop={1}>
										<Text color={theme.text}>tab </Text>
										<Text color={theme.muted}>agentes </Text>
										<Text color={theme.text}> ctrl+p </Text>
										<Text color={theme.muted}>comandos</Text>
									</Box>
								</>
							)}
						</Box>
						{!overlay && rows >= 20 ? (
							<Box marginTop={1} width={promptWidth}>
								<Text wrap="truncate-end">
									<Text color={theme.warn}>* </Text>
									<Text color={theme.muted}>Dica: {tip}</Text>
								</Text>
							</Box>
						) : null}
						{showPanels ? (
							<HomePanels
								theme={theme}
								width={promptWidth}
								panels={[
									{
										title: 'Comece por',
										rows: [
											['/connect', 'conectar um provedor'],
											['/models', 'escolher o modelo'],
											['@arquivo', 'anexar do projeto'],
											['!comando', 'rodar no terminal'],
											['ctrl+p', 'todos os comandos'],
											['/help', 'atalhos e ajuda'],
										],
									},
									{
										title: 'Nesta sessão',
										rows: [
											['pasta', cwd],
											['git', branch ?? 'sem branch'],
											['modelo', spec && cfg.model ? cfg.model : 'nenhum (/connect)'],
											['modo', cfg.mode === 'build' ? 'Construir' : 'Planejar'],
											['autoaprovar', auto ? 'ligado' : 'desligado'],
											['versão', VERSION],
										],
									},
								]}
							/>
						) : null}
					</Box>
					{sidebarBox}
				</Box>
			) : (
				<Box flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} flexDirection="row">
					<Box flexGrow={1} minWidth={0} minHeight={0} flexDirection="column" paddingX={2} paddingTop={1}>
						{!sidebar ? (
							<Box flexShrink={0} justifyContent="space-between">
								<Box flexShrink={1} minWidth={0}>
									<Text bold color={theme.text} wrap="truncate-end">
										{titleFrom(history.current)}
									</Text>
								</Box>
								<Box flexShrink={0} marginLeft={2}>
									<Text color={theme.muted} wrap="truncate-end">
										{spec && cfg.model ? cfg.model : 'sem modelo'}
									</Text>
								</Box>
							</Box>
						) : null}
						<Box ref={viewport} flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} flexDirection="column" overflow="hidden" justifyContent="flex-end">
							<Box ref={content} flexDirection="column" flexShrink={0} marginBottom={-scroll}>
								{hidden > 0 ? <Text color={theme.muted}>… {hidden} mensagens antigas fora da tela (use /export para ver tudo)</Text> : null}
								{blocks.slice(hidden).map(block => (
									<BlockView key={block.id} block={block} theme={theme} showThinking={showThinking} details={details} />
								))}
								{live.thinking && showThinking ? (
									<Box marginTop={1} paddingLeft={3}>
										<Text italic color={theme.muted}>
											Pensando: {live.thinking.trim()}
										</Text>
									</Box>
								) : null}
								{live.text ? (
									<Box marginTop={1} paddingLeft={3}>
										<Markdown text={live.text} theme={theme} />
									</Box>
								) : null}
							</Box>
						</Box>
						{scroll > 0 ? (
							<Text color={theme.muted}>
								↓ {scroll} linhas abaixo · <Text color={theme.text}>End</Text> volta ao fim
							</Text>
						) : null}
						{busy ? <StatusLine theme={theme} since={started.current} thinking={showThinking ? live.thinking : ''} tool={runningTool} phase={overlay?.kind === 'approval' ? 'aprovacao' : runningTool ? 'trabalhando' : live.text ? 'gerando' : live.thinking ? 'pensando' : 'aguardando'} waitLabel={waitLabel} /> : null}
						{queuePaused && queued.length > 0 ? <Text color={theme.warn}>Fila pausada por 429; envie uma mensagem após a espera para retomar.</Text> : null}
						{queued.map((item, index) => (
							<Box key={`${index}-${item}`} paddingLeft={3}>
								<Text color={theme.muted} wrap="truncate-end">
									{'> na fila: '}{item.split('\n')[0]}
								</Text>
							</Box>
						))}
						<Box marginTop={1} flexShrink={0} flexDirection="column">
							{overlay ? (
								renderOverlay()
							) : (
								<>
									{prompt}
									<Suggestions theme={theme} items={suggestionItems} active={active} maxItems={suggestionMax} />
								</>
							)}
						</Box>
					</Box>
					{sidebarBox}
				</Box>
			)}
			<Footer
				theme={theme}
				selecting={selecting}
				cwd={cwd}
				branch={sidebar ? undefined : branch}
				busy={busy}
				auto={auto}
				columns={columns}
				tokens={!sidebar && usage.context > 0 ? `${formatTokens(usage.context)}${limit ? ` (${Math.round((usage.context / limit) * 100)}%)` : ''} tokens${usage.cost ? ` · ${usage.cost}` : ''}` : undefined}
			/>
		</Box>
	);
	if (!selecting) selectionFrame.current = null;
	else selectionFrame.current ??= screen;
	return selectionFrame.current ?? screen;
}
