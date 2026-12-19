import { stripVTControlCharacters } from "node:util";
import type { ExtensionAPI, Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { Container, Spacer, Text, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";
import { formatDuration } from "./widget/run-stats.ts";

type Timing = { startedAt?: number; endedAt?: number; outputLines?: number };
type Context = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];
type Result = Parameters<NonNullable<ToolRenderers["renderResult"]>>[0];

export function formatElapsed(ms: number): string {
	return ms < 10_000 ? `${(Math.max(0, ms) / 1000).toFixed(1)}s` : formatDuration(ms);
}

export function countOutputLines(result: Result): number {
	const details = result.details as { truncation?: { truncated?: boolean; totalLines?: number } } | undefined;
	if (details?.truncation?.truncated && typeof details.truncation.totalLines === "number") return details.truncation.totalLines;
	const text = result.content.map((part) => part.type === "text" ? part.text : "").join("\n").trim();
	return text ? text.split("\n").length : 0;
}

export function bashMeta(state: Timing, durationMs: number | undefined, now = Date.now()): string {
	const parts: string[] = [];
	const elapsed = durationMs ?? (state.startedAt === undefined ? undefined : (state.endedAt ?? now) - state.startedAt);
	if (elapsed !== undefined) parts.push(formatElapsed(elapsed));
	if (state.outputLines !== undefined) parts.push(`${state.outputLines} line${state.outputLines === 1 ? "" : "s"}`);
	return parts.length ? `(${parts.join(" · ")})` : "";
}

export function bashCallLines(command: string, meta: string, width: number, expanded: boolean, theme: Pick<Theme, "fg" | "bold">): string[] {
	const title = (text: string) => theme.fg("toolTitle", theme.bold(text));
	const suffix = meta ? ` ${theme.fg("muted", meta)}` : "";
	if (expanded) {
		const lines = wrapTextWithAnsi(title(`$ ${command}`) + suffix, Math.max(1, width));
		return lines.length ? lines : [""];
	}
	const lines = command.split("\n");
	const first = lines.length > 1 ? `${lines[0]} …` : (lines[0] ?? "");
	const room = Math.max(4, width - visibleWidth(suffix));
	return [truncateToWidth(title(`$ ${first}`), room, theme.fg("toolTitle", "…")) + suffix];
}

type Read = () => { command: string; meta: string; expanded: boolean };

class BashCall implements Component {
	read: Read;
	theme: Pick<Theme, "fg" | "bold">;
	constructor(read: Read, theme: Pick<Theme, "fg" | "bold">) {
		this.read = read;
		this.theme = theme;
	}
	private cache?: { key: string; lines: string[] };
	render(width: number): string[] {
		const { command, meta, expanded } = this.read();
		const key = `${width}\0${expanded}\0${meta}\0${command}`;
		if (this.cache?.key !== key) this.cache = { key, lines: bashCallLines(command, meta, width, expanded, this.theme) };
		return this.cache.lines;
	}
	invalidate() { this.cache = undefined; }
}

function commandOf(args: unknown): string {
	const command: unknown = typeof args === "object" && args !== null ? Object.getOwnPropertyDescriptor(args, "command")?.value : undefined;
	return typeof command === "string" ? command : "";
}

const TIMER_LINE = /^(?:Took|Elapsed) \d/;

function dropTimer(component: Component) {
	const box = component as Partial<Pick<Container, "children" | "removeChild">>;
	if (!Array.isArray(box.children) || typeof box.removeChild !== "function") return;
	const last = box.children.at(-1);
	const text: unknown = last ? Object.getOwnPropertyDescriptor(last, "text")?.value : undefined;
	if (last && typeof text === "string" && TIMER_LINE.test(stripVTControlCharacters(text).trim())) box.removeChild(last);
}

function dropLeadingGap(component: Component) {
	const box = component as Partial<Pick<Container, "children" | "removeChild">>;
	if (!Array.isArray(box.children) || typeof box.removeChild !== "function") return;
	const first = box.children[0];
	if (first instanceof Spacer) box.removeChild(first);
	else if (first instanceof Text) {
		const text: unknown = Object.getOwnPropertyDescriptor(first, "text")?.value;
		if (typeof text === "string" && text.startsWith("\n")) first.setText(text.slice(1));
	}
}

export function compactBash(base: ToolRenderers | undefined): ToolRenderers {
	return {
		...base,
		renderCall(_args, theme, context: Context) {
			const state = context.state as Timing;
			if (context.executionStarted) state.startedAt ??= Date.now();
			const read = () => ({
				command: commandOf(context.args),
				meta: bashMeta(state, context.durationMs),
				expanded: context.expanded,
			});
			if (!(context.lastComponent instanceof BashCall)) return new BashCall(read, theme);
			context.lastComponent.read = read;
			context.lastComponent.theme = theme;
			context.lastComponent.invalidate();
			return context.lastComponent;
		},
		renderResult(result, options, resultTheme, context) {
			const state = context.state as Timing;
			state.outputLines = countOutputLines(result);
			if (!options.isPartial || context.isError) state.endedAt ??= Date.now();
			const component = base?.renderResult?.(result, options, resultTheme, context) ?? new Container();
			dropTimer(component);
			dropLeadingGap(component);
			return component;
		},
	};
}

export function registerBashCall(pi: ExtensionAPI) {
	pi.registerToolRenderer?.((toolName, next) => toolName === "bash" ? compactBash(next()) : next());
}
