export type Options = {
	folder?: string;
	continue: boolean;
	session?: string;
	version: boolean;
	help: boolean;
	ui: boolean;
	port?: number;
	open: boolean;
	/** Bare `rune` (or just a folder): TUI opens and asks about the web version. */
	askWeb: boolean;
	error?: string;
};

export function parseArgs(args: string[]): Options {
	const options: Options = {continue: false, version: false, help: false, ui: false, open: true, askWeb: false};
	for (let index = 0; index < args.length; index += 1) {
		const arg = args[index] ?? '';
		if (arg === '-v' || arg === '--version') options.version = true;
		else if (arg === '-h' || arg === '--help') options.help = true;
		else if (arg === '-c' || arg === '--continue') options.continue = true;
		else if (arg === 'ui' || arg === '--ui') options.ui = true;
		else if (arg === '--no-open') options.open = false;
		else if (arg === '--port') {
			const value = Number(args[index + 1]);
			if (!Number.isInteger(value) || value < 0 || value > 65535) options.error = 'Porta inválida depois de --port.';
			else options.port = value;
			index += 1;
		} else if (arg === '-s' || arg === '--session') {
			const id = args[index + 1];
			if (!id) options.error = 'Falta o id depois de --session.';
			else options.session = id;
			index += 1;
		} else if (arg.startsWith('-')) options.error = `Opção desconhecida: ${arg}`;
		else options.folder = arg;
	}
	// Only a bare invocation asks; `rune ui`, `--help`, `-c`, `--no-open` etc. go straight.
	options.askWeb = options.open && !options.ui && !options.help && !options.version && !options.continue && !options.session && !options.error && args.every(arg => !arg.startsWith('-'));
	return options;
}
