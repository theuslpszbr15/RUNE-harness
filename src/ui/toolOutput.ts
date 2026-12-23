import type {ToolStatus} from '../agent.js';

/** VS Code-style disclosure: a one-line summary first, output on demand. */
export const SHORT_TOOL_OUTPUT_LINES = 3;
export const SHORT_TOOL_OUTPUT_CHARS = 240;

export function toolOutputLines(output: string | undefined): string[] {
	return (output ?? '').split('\n').filter(line => line.trim());
}

export function isLongToolOutput(output: string | undefined): boolean {
	if (!output) return false;
	return toolOutputLines(output).length > SHORT_TOOL_OUTPUT_LINES || output.length > SHORT_TOOL_OUTPUT_CHARS;
}

export function toolOutputMeta(output: string | undefined): string {
	if (!output) return '';
	const lines = toolOutputLines(output).length;
	const bytes = new TextEncoder().encode(output).length;
	const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
	return `${lines} ${lines === 1 ? 'linha' : 'linhas'} · ${size}`;
}

export function relevantErrorLines(output: string | undefined, max = 5): string[] {
	const lines = toolOutputLines(output);
	const relevant = lines.filter(line =>
		/erro|error|fail|falha|exception|traceback|denied|negado|não foi|nao foi|enoent|exit code|código de saída/i.test(line),
	);
	return (relevant.length > 0 ? relevant : lines.slice(-max)).slice(0, max);
}

export function shouldOpenToolOutput(status: ToolStatus, output: string | undefined, expanded: boolean): boolean {
	if (!output) return false;
	if (status === 'error' || status === 'denied') return true;
	return expanded || !isLongToolOutput(output);
}
