import {homedir, tmpdir} from 'node:os';
import {isAbsolute, resolve, sep} from 'node:path';

// Local guard for shell commands (no external service sees them): some never run, others always ask,
// even with auto-approve on; 'confirmar' asks unless the user turned auto-approve on.

export type Perigo = {nivel: 'bloqueado' | 'confirmar'; motivo: string};

const NUNCA: [RegExp, string][] = [
	[/\bformat(\.com)?\s+[a-z]:|\b(diskpart|format-volume|clear-disk|initialize-disk|remove-partition|mkfs(\.\w+)?)\b/i, 'formata ou particiona disco'],
	[/\b(bcdedit|vssadmin\s+delete|cipher(\.exe)?\s+\/w)\b/i, 'mexe na inicialização ou apaga cópias de segurança do Windows'],
	[/\bdd\s+[^;\n]*\bof=\/dev\//i, 'grava direto num disco'],
	[/\b(stop-computer|restart-computer)\b|\bshutdown(\.exe)?\s+[/-][srp]\b/i, 'desliga ou reinicia o computador'],
	[/\breg(\.exe)?\s+delete\s+(hklm|hkey_local_machine)\b|remove-item[^;\n]*\bhklm:/i, 'apaga chaves do registro do sistema'],
];

const SEMPRE_PERGUNTAR: [RegExp, string][] = [
	[/\bgit\s+push\b[^;\n|]*\s(--force(-with-lease)?|-f)\b/i, 'git push forçado reescreve o histórico no servidor'],
	[/\bgit\s+reset\s+[^;\n|]*--hard\b/i, 'git reset --hard descarta mudanças não salvas'],
	[/\bgit\s+clean\s+-[a-z]*f/i, 'git clean apaga arquivos que não estão no git'],
];

const APAGAR = /^\s*(&\s*)?(remove-item|ri|rm|rmdir|rd|del|erase)(\.exe)?\s+(.*)$/i;

function expandir(caminho: string): string | undefined {
	let c = caminho.replace(/^['"]|['"]$/g, '');
	c = c.replace(/^~(?=$|[\\/])/, homedir()).replace(/\$HOME\b/gi, homedir());
	c = c.replace(/\$env:(\w+)/gi, (_, nome: string) => process.env[nome] ?? process.env[nome.toUpperCase()] ?? `\u0000`);
	c = c.replace(/%(\w+)%/g, (_, nome: string) => process.env[nome] ?? `\u0000`);
	// Unknown variables or expressions: the path cannot be known here.
	if (c.includes('\u0000') || /[$`(){}]/.test(c)) return undefined;
	return c.replace(/[\\/]\*(\.\*)?$/, '') || c;
}

function alvos(resto: string): string[] {
	const lista: string[] = [];
	for (const m of resto.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
		const token = m[1] ?? m[2] ?? m[3] ?? '';
		if (!token || (m[3] !== undefined && (/^-/.test(token) || /^\/[a-z]$/i.test(token)))) continue;
		lista.push(token);
	}
	return lista;
}

const mesmo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const dentro = (alvo: string, pasta: string) => {
	const a = alvo.toLowerCase();
	const p = pasta.toLowerCase().replace(/[\\/]+$/, '');
	return a === p || a.startsWith(p + sep);
};

function protegidas(): string[] {
	const casa = homedir();
	const lista = [casa, ...['Desktop', 'Documents', 'Downloads', 'Pictures', 'OneDrive', '.rune', '.ssh'].map(p => resolve(casa, p))];
	if (process.platform === 'win32') {
		const sistema = process.env['SystemRoot'] ?? 'C:\\Windows';
		lista.push(sistema, process.env['ProgramFiles'] ?? 'C:\\Program Files', process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', process.env['ProgramData'] ?? 'C:\\ProgramData', resolve(casa, '..'));
	} else lista.push('/etc', '/usr', '/bin', '/sbin', '/var', '/home', '/boot', '/lib');
	return lista;
}

function avaliarApagar(resto: string, raiz: string): Perigo | undefined {
	const projeto = resolve(raiz);
	for (const bruto of alvos(resto)) {
		const c = expandir(bruto);
		if (!c) continue;
		const alvo = resolve(isAbsolute(c) ? c : resolve(projeto, c));
		if (/^[a-z]:\\?$/i.test(alvo) || alvo === '/') return {nivel: 'bloqueado', motivo: `apagaria a raiz do disco (${alvo})`};
		if (protegidas().some(p => mesmo(alvo, p) || dentro(p, alvo))) return {nivel: 'bloqueado', motivo: `apagaria uma pasta do sistema ou do usuário (${alvo})`};
		if (dentro(alvo, tmpdir()) && !mesmo(alvo, tmpdir())) continue;
		if (dentro(projeto, alvo)) return {nivel: 'confirmar', motivo: `apaga a pasta do projeto inteira ou uma pasta acima dela (${alvo})`};
		if (!dentro(alvo, projeto)) return {nivel: 'confirmar', motivo: `apaga fora da pasta do projeto (${alvo})`};
		if (/[\\/]\.git$/i.test(alvo)) return {nivel: 'confirmar', motivo: 'apaga o histórico do git do projeto'};
	}
	return undefined;
}

export function avaliarComando(comando: string, raiz: string): Perigo | undefined {
	for (const [re, motivo] of NUNCA) if (re.test(comando)) return {nivel: 'bloqueado', motivo};
	let achado: Perigo | undefined;
	for (const parte of comando.split(/;|&&|\|\||\r?\n|\|/)) {
		const m = APAGAR.exec(parte);
		const p = m ? avaliarApagar(m[4] ?? '', raiz) : undefined;
		if (p?.nivel === 'bloqueado') return p;
		achado ??= p;
	}
	if (achado) return achado;
	for (const [re, motivo] of SEMPRE_PERGUNTAR) if (re.test(comando)) return {nivel: 'confirmar', motivo};
	return undefined;
}
