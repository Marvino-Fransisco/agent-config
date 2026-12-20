import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import { truncateToWidth, visibleWidth, type Component, type OverlayHandle, type OverlayOptions, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";

const LIMIT = 2000;
const BLUE = "\x1b[38;2;90;175;255m";
const FG_RESET = "\x1b[39m";
type Known = { text: string; offset: number };
const prompts = new Map<string, Known>();
let promptRevision = 0;
const ZONES = /\x1b\]133;[ABC](?:\x07|\x1b\\)/g;

export function promptKey(line: string) {
	return stripVTControlCharacters(line.replace(ZONES, "")).trim().replace(/^❯\s*/, "");
}

export function rememberPrompt(lines: readonly string[], text: unknown) {
	if (typeof text !== "string") return;
	const offset = lines.findIndex((line) => stripVTControlCharacters(line).trim() !== "");
	if (offset < 0) return;
	const key = promptKey(lines[offset]!);
	if (!key) return;
	promptRevision++;
	prompts.delete(key);
	prompts.set(key, { text, offset });
	if (prompts.size > LIMIT) prompts.delete(prompts.keys().next().value!);
}

export function forgetPrompts() {
	promptRevision++;
	prompts.clear();
}

type ScrollState = { scrollTop: number; isFollowingEnd?: boolean; scrollTo(row: number): void };
type Box = { rect?: { x: number; y: number; width: number; height: number }; scrollView?: unknown; scrollContentLines?: readonly string[]; children?: Box[] };
type SelectionEvent = { button: number; release: boolean; y: number };
type ViewportHost = TUI & {
	mode?: string;
	currentLayout?: { root?: Box; primaryScrollView?: ScrollState };
	requestViewRender?(): void;
	handleSelectionMouseEvent?(event: SelectionEvent): void;
};

type PromptMatch = { row: number; text: string };
type Lookup = { lines: readonly string[]; revision: number; top: number; matchRow: number; result?: PromptMatch };

function lookupPrompt(lines: readonly string[], scrollTop: number, known: ReadonlyMap<string, Known>, previous?: Lookup): Lookup {
	if (previous && (previous.lines !== lines || previous.revision !== promptRevision)) previous = undefined;
	const lookup = { lines, revision: promptRevision, top: scrollTop };
	for (let row = Math.min(scrollTop + 4, lines.length) - 1; row >= 0; row--) {
		if (previous && row < previous.top && row >= previous.matchRow && (!previous.result || previous.result.row < scrollTop)) {
			return { ...lookup, matchRow: previous.matchRow, result: previous.result };
		}
		const line = lines[row] ?? "";
		const found = line ? known.get(promptKey(line)) : undefined;
		const start = found ? row - found.offset : row;
		if (found && start < scrollTop) return { ...lookup, matchRow: row, result: { row: Math.max(0, start), text: found.text } };
	}
	return { ...lookup, matchRow: -1 };
}

export function findPromptAbove(lines: readonly string[], scrollTop: number, known: ReadonlyMap<string, Known> = prompts) {
	return lookupPrompt(lines, scrollTop, known).result;
}

export function stickyLine(text: string, width: number, theme: Pick<Theme, "fg" | "bg" | "bold">) {
	const first = text.split("\n").find((line) => line.trim()) ?? "";
	const hint = theme.fg("muted", " ↑ click to jump ");
	const room = Math.max(1, width - (width >= 50 ? visibleWidth(hint) : 0));
	const body = truncateToWidth(` ${BLUE}${theme.bold("❯")}${FG_RESET} ${theme.fg("userMessageText", first.trim())}`, room, "…");
	const tail = width >= 50 ? hint : "";
	return theme.bg("userMessageBg", body + " ".repeat(Math.max(0, width - visibleWidth(body) - visibleWidth(tail))) + tail);
}

function primaryBox(host: ViewportHost) {
	const layout = host.currentLayout;
	const view = layout?.primaryScrollView;
	if (!layout?.root || !view) return undefined;
	const stack = [layout.root];
	while (stack.length) {
		const box = stack.pop()!;
		if (box.scrollView === view && box.rect && box.scrollContentLines) return { view, rect: box.rect, lines: box.scrollContentLines };
		stack.push(...(box.children ?? []));
	}
	return undefined;
}

export function createStickyPrompt(tui: TUI, theme: Theme) {
	const host = tui as ViewportHost;
	let target: { row: number; text: string; view: ScrollState } | undefined;
	let current: string[] = [];
	let previous: Lookup | undefined;
	const select = host.handleSelectionMouseEvent;
	let anchoringBelowHeader = false;
	const options: OverlayOptions = { row: 0, col: 0, width: 1, nonCapturing: true };
	options.visible = (width) => {
		if (anchoringBelowHeader) return false;
		update(width);
		return current.length > 0;
	};

	const update = (width: number) => {
		const box = host.mode === "fullscreen" ? primaryBox(host) : undefined;
		previous = box && box.view.isFollowingEnd === false && box.view.scrollTop + box.rect.height < box.lines.length
			? lookupPrompt(box.lines, box.view.scrollTop, prompts, previous)
			: undefined;
		const found = previous?.result;
		target = box && found ? { ...found, view: box.view } : undefined;
		if (!box || !target) {
			current = [];
			return;
		}
		options.row = box.rect.y;
		options.col = box.rect.x;
		options.width = Math.max(1, box.rect.width);
		current = [stickyLine(target.text, Math.max(1, Math.min(width, box.rect.width)), theme)];
	};

	const component: Component & { handleMouse(event: TuiMouseEvent): { handled: true } | undefined } = {
		render(width: number) {
			update(width);
			return current;
		},
		invalidate() {},
		handleMouse(event) {
			if (event.type !== "click" || event.button !== "left" || !target) return undefined;
			target.view.scrollTo(target.row);
			if (host.requestViewRender) host.requestViewRender();
			else tui.requestRender();
			return { handled: true };
		},
	};

	update(tui.terminal.columns);
	const handle: OverlayHandle = tui.showOverlay(component, options);
	if (!select) return () => handle.hide();
	const selectThroughHeader = (event: SelectionEvent) => {
		if (event.release || (event.button & 32) !== 0) return select.call(tui, event);
		const bounds = handle.getBounds();
		anchoringBelowHeader = bounds !== undefined && event.y >= bounds.row + bounds.height;
		try {
			select.call(tui, event);
		} finally {
			anchoringBelowHeader = false;
		}
	};
	host.handleSelectionMouseEvent = selectThroughHeader;
	return () => {
		if (host.handleSelectionMouseEvent === selectThroughHeader) host.handleSelectionMouseEvent = select;
		handle.hide();
	};
}
