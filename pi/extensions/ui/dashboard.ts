import type { ExtensionAPI, ExtensionContext, ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, type OverlayOptions, type TUI } from "@earendil-works/pi-tui";

const CAT = [
	"▟▙        ▟▙",
	"████████████",
	"█▄   ▄▄   ▄█",
	" ▀████████▀ ",
];
const BOTTOM_ROWS = 6;

const PAD = 3;
const GAP = "   ";
const MIN_CARD = CAT[0]!.length + GAP.length + 24 + PAD * 2;
const HINTS: Array<[string, string]> = [["/", "commands"], ["@", "files"], ["alt+/", "picker"], ["shift+↑↓", "thinking"]];

type Rgb = [number, number, number];
const rgb = (r: number, g: number, b: number) => (text: string) => `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m`;
const BRIGHT = rgb(150, 210, 255);
const BLUE = rgb(90, 175, 255);
const MUTED = rgb(70, 125, 185);
const FRAME = rgb(48, 92, 150);
const ACCENT = rgb(120, 200, 255);
const SKY: Rgb = [175, 228, 255];
const DEEP: Rgb = [70, 140, 240];

const mix = (from: Rgb, to: Rgb, t: number): Rgb => from.map((value, i) => Math.round(value + (to[i]! - value) * t)) as Rgb;
const shade = (t: number) => rgb(...mix(SKY, DEEP, t));
const bold = (text: string) => `\x1b[1m${text}\x1b[22m`;
const gradient = (text: string) => {
	const chars = [...text];
	return chars.map((char, i) => shade(i / Math.max(1, chars.length - 1))(char)).join("");
};
const padTo = (line: string, width: number) => line + " ".repeat(Math.max(0, width - visibleWidth(line)));

export function registerDashboard(pi: ExtensionAPI, getFooterData: () => ReadonlyFooterDataProvider | undefined): void {
	let hide: (() => void) | undefined;
	const dismiss = () => {
		hide?.();
		hide = undefined;
	};
	pi.events?.on?.("ui:tutor:split", dismiss);
	pi.events?.on?.("ui:dashboard:dismiss", dismiss);

	pi.on("session_start", (event, ctx) => {
		hide = undefined;
		if (ctx.mode !== "tui") return;
		const fresh = (event.reason === "startup" || event.reason === "new")
			&& !ctx.sessionManager.getBranch().some((e) => e.type === "message");
		if (!fresh) {
			ctx.ui.setHeader(undefined);
			return;
		}
		ctx.ui.setHeader((tui) => {
			const close = showDashboard(tui, sessionRows(ctx, getFooterData));
			hide = close;
			return { render: () => [], invalidate() {}, dispose: close };
		});
	});

	pi.on("input", dismiss);
}

function sessionRows(ctx: ExtensionContext, getFooterData: () => ReadonlyFooterDataProvider | undefined) {
	let cached: { key: string; lines: string[] } | undefined;
	return (width: number): string[] => {
		const home = process.env.HOME;
		let cwd = ctx.sessionManager.getCwd();
		if (home && cwd.startsWith(home)) cwd = `~${cwd.slice(home.length)}`;
		const branch = getFooterData()?.getGitBranch();
		let model = ctx.model?.id ?? "no model";
		if (ctx.model?.reasoning) model += ` • ${ctx.thinkingLevel || "off"}`;
		const path = `${cwd}${branch ? ` (${branch})` : ""}`;
		const key = `${width}\0${model}\0${path}`;
		if (cached?.key !== key) cached = { key, lines: card(model, path, width) };
		return cached.lines;
	};
}

function card(model: string, path: string, width: number): string[] {
	const mascot = CAT.map((line, i) => shade(i / (CAT.length - 1))(line));
	const title = `${bold(gradient("pi coding agent"))} ${MUTED(`v${VERSION}`)}`;
	if (width < MIN_CARD + 2) return [...mascot, title, BLUE(model), MUTED(path)];
	const field = (icon: string, label: string, value: string) => `${ACCENT(icon)} ${MUTED(label.padEnd(6))}${value}`;
	const details = [title, FRAME("─".repeat(visibleWidth(title))), field("◆", "model", BLUE(model)), field("◇", "path", BRIGHT(path))];
	const body = mascot.map((line, i) => `${line}${GAP}${details[i]}`);
	const hintItems = HINTS.map(([key, label]) => `${BRIGHT(key)} ${MUTED(label)}`);
	const joinHints = (items: string[]) => items.join(FRAME("  ·  "));
	const inner = Math.min(width - 2, Math.max(...body.map(visibleWidth), visibleWidth(joinHints(hintItems))) + PAD * 2);
	const content = inner - PAD * 2;
	while (hintItems.length > 1 && visibleWidth(joinHints(hintItems)) > content) hintItems.pop();
	const hints = joinHints(hintItems);
	const side = " ".repeat(PAD);
	const row = (line: string) => `${FRAME("│")}${side}${padTo(truncateToWidth(line, content, "…"), content)}${side}${FRAME("│")}`;
	const hintWidth = Math.min(content, visibleWidth(hints));
	return [
		FRAME(`╭${"─".repeat(inner)}╮`),
		row(""),
		...body.map(row),
		row(""),
		row(FRAME("┄".repeat(content))),
		row(" ".repeat(Math.floor((content - hintWidth) / 2)) + hints),
		FRAME(`╰${"─".repeat(inner)}╯`),
	];
}

function showDashboard(tui: TUI, getRows: (width: number) => string[]) {
	const options: OverlayOptions = { width: "100%", row: 0, nonCapturing: true };
	let cached: { rows: string[]; width: number; height: number; lines: string[] } | undefined;
	let handle: ReturnType<TUI["showOverlay"]> | undefined = tui.showOverlay({
		invalidate() { cached = undefined; },
		render(width: number): string[] {
			const content = getRows(width);
			const height = tui.terminal.rows;
			if (cached?.rows === content && cached.width === width && cached.height === height) return cached.lines;
			const blockWidth = Math.max(...content.map(visibleWidth));
			const padding = " ".repeat(Math.max(0, Math.floor((width - blockWidth) / 2)));
			options.row = Math.max(0, Math.floor((height - BOTTOM_ROWS - content.length) / 2));
			const lines = content.map((line) => padding + truncateToWidth(line, width - padding.length, "…"));
			cached = { rows: content, width, height, lines };
			return lines;
		},
	}, options);
	return () => {
		handle?.hide();
		handle = undefined;
		cached = undefined;
	};
}
