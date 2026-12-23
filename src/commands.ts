export type Command = {name: string; hint: string; aliases?: string[]};

export const COMMANDS: Command[] = [
	{name: 'connect', hint: 'conectar provedor ou colar uma chave de API'},
	{name: 'models', hint: 'escolher o modelo'},
	{name: 'sessions', hint: 'retomar uma conversa', aliases: ['resume']},
	{name: 'rename', hint: 'renomear esta conversa: /rename <título>'},
	{name: 'remember', hint: 'guardar uma nota pra todas as conversas: /remember <texto>'},
	{name: 'memory', hint: 'ver o que o RUNE lembra de ti'},
	{name: 'retry', hint: 'pedir a última mensagem de novo'},
	{name: 'new', hint: 'começar uma conversa nova', aliases: ['clear']},
	{name: 'undo', hint: 'desfazer a última resposta e os arquivos que ela mudou'},
	{name: 'init', hint: 'criar ou atualizar o AGENTS.md deste projeto'},
	{name: 'auto', hint: 'autoaprovar tudo sem perguntar (liga/desliga)'},
	{name: 'themes', hint: 'trocar o tema', aliases: ['theme']},
	{name: 'thinking', hint: 'mostrar ou ocultar o raciocínio'},
	{name: 'details', hint: 'expandir ou recolher a saída longa das ferramentas'},
	{name: 'compact', hint: 'resumir a conversa para liberar contexto', aliases: ['summarize']},
	{name: 'export', hint: 'salvar a conversa em Markdown'},
	{name: 'copy', hint: 'copiar a última resposta'},
	{name: 'select', hint: 'alternar seleção de texto com o mouse'},
	{name: 'disconnect', hint: 'remover as credenciais de um provedor'},
	{name: 'update', hint: 'procurar e instalar atualização do RUNE'},
	{name: 'mcp', hint: 'servidores MCP: /mcp, /mcp on|off <nome>, /mcp reload'},
	{name: 'todo', hint: 'lista de tarefas do agente: /todo, /todo clear'},
	{name: 'image', hint: 'anexar imagem na próxima mensagem: /image <caminho>'},
	{name: 'pasta', hint: 'trocar a pasta desta conversa: /pasta <caminho>', aliases: ['cwd']},
	{name: 'help', hint: 'atalhos e comandos'},
	{name: 'exit', hint: 'sair', aliases: ['quit', 'q']},
];

export function findCommand(name: string, extra: Command[] = []): Command | undefined {
	const wanted = name.toLowerCase();
	return [...COMMANDS, ...extra].find(command => command.name === wanted || command.aliases?.includes(wanted));
}

/** Commands whose name starts with what was typed after the slash. */
export function suggest(input: string, extra: Command[] = []): Command[] {
	if (!input.startsWith('/') || /\s/.test(input)) return [];
	const typed = input.slice(1).toLowerCase();
	return [...COMMANDS, ...extra.filter(item => !COMMANDS.some(builtin => builtin.name === item.name))].filter(command => command.name.startsWith(typed));
}

export function parseCommand(input: string): {name: string; args: string} {
	const [head = '', ...rest] = input.slice(1).trim().split(/\s+/);
	return {name: head.toLowerCase(), args: rest.join(' ')};
}
