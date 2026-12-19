import { stripVTControlCharacters } from "node:util";
import { CustomEditor, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type AutocompleteProvider, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { autocompleteHint, autocompleteTitle, ruleText } from "../../shared/autocomplete-widget.ts";
import { hideCaret } from "../../shared/caret.ts";
import { slashToken, type createSlashAnywhere } from "./slash-anywhere.ts";
import { markerAt, type ImageMarkers } from "./image-markers.ts";
import type { MarkerPreview } from "./marker-preview.ts";

const BLUE_RAIL = "\x1b[38;2;90;175;255m│\x1b[39m ";
const BORDER_RE = /^(?=.*─)\s*─*\s*(?:[↑↓]\s*\d+\s*more\s*─*\s*)?$/i;
const PLAIN_RULE = /^─+$/;
const SLASH_CHAR = /^[\w/:-]$/;
const BRACKETED_PASTE = /^\x1b\[200~([\s\S]*)\x1b\[201~$/;
let triggerAutocomplete: ((this: unknown) => void) | null | undefined;
function autocompleteTrigger() {
	if (triggerAutocomplete === undefined) {
		const value = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(CustomEditor.prototype), "tryTriggerAutocomplete")?.value;
		triggerAutocomplete = typeof value === "function" ? value : null;
	}
	return triggerAutocomplete;
}

export class PipeCursorEditor extends CustomEditor {
	private confirmAbort: "inline" | "widget" | undefined;
	private inputRules: [number, number] | undefined;
	private menuRows: { start: number; count: number; box: number; boxStart: number; offset: number } | undefined;
	private readonly run: Pick<ExtensionContext, "isIdle" | "abort"> & {
		placeAbortPrompt?: (render?: (width: number) => string[]) => boolean;
		slashAnywhere?: ReturnType<typeof createSlashAnywhere>;
		imageMarkers?: ImageMarkers;
		markerPreview?: () => MarkerPreview | undefined;
		clock?: () => string | undefined;
		chevron?: () => string;
	};
	private readonly bindings: ConstructorParameters<typeof CustomEditor>[2];

	constructor(run: PipeCursorEditor["run"], ...args: ConstructorParameters<typeof CustomEditor>) {
		super(...args);
		this.run = run;
		this.bindings = args[2];
		this.setPaddingX(2);
	}

	setPaddingX(padding: number): void {
		super.setPaddingX(Math.max(2, padding));
	}

	setAutocompleteProvider(provider: AutocompleteProvider): void {
		super.setAutocompleteProvider(this.run.slashAnywhere?.wrap(provider, this) ?? provider);
	}

	pickSlash(): Promise<void> | undefined {
		return this.run.slashAnywhere?.pick(this);
	}

	private currentSlashToken() {
		if (!this.run.slashAnywhere) return;
		const { line, col } = this.getCursor();
		return slashToken(this.getLines(), line, col);
	}

	insertTextAtCursor(text: string): void {
		super.insertTextAtCursor(this.imageMarkerText(text) ?? text);
	}

	private imageMarkerText(text: string) {
		const markers = this.run.imageMarkers?.markers(text, this.getText());
		if (!markers) return;
		const { line, col } = this.getCursor();
		const before = this.getLines()[line]?.[col - 1];
		const after = this.getLines()[line]?.[col];
		return `${before && !/\s/.test(before) ? " " : ""}${markers}${after && !/\s/.test(after) ? " " : ""}`;
	}

	clearAbortConfirmation(): void {
		if (!this.confirmAbort) return;
		const inWidget = this.confirmAbort === "widget";
		this.confirmAbort = undefined;
		if (inWidget) this.run.placeAbortPrompt?.();
		this.tui.requestRender();
	}

	handleInput(data: string): void {
		const interrupt = this.bindings.matches(data, "app.interrupt");
		if (this.confirmAbort) {
			this.clearAbortConfirmation();
			if (!this.run.isIdle()) {
				if (matchesKey(data, "enter")) {
					this.run.abort();
					return;
				}
				if (interrupt || matchesKey(data, "escape")) return;
			}
		}
		if (interrupt && !this.isShowingAutocomplete() && !this.run.isIdle()) {
			this.confirmAbort = this.run.placeAbortPrompt?.((width) => this.renderAbortPrompt(width)) ? "widget" : "inline";
			this.tui.requestRender();
			return;
		}
		const pasted = BRACKETED_PASTE.exec(data)?.[1];
		const markers = pasted === undefined ? undefined : this.imageMarkerText(pasted);
		if (markers) {
			super.insertTextAtCursor(markers);
			return;
		}
		const wasCompleting = this.isShowingAutocomplete();
		super.handleInput(data);
		if (!wasCompleting && SLASH_CHAR.test(data) && this.currentSlashToken()?.inline) autocompleteTrigger()?.call(this);
	}

	handleMouse(event: TuiMouseEvent) {
		const menu = this.menuRows;
		if (!menu) return super.handleMouse(event);
		const y = event.y - menu.offset;
		if (y >= menu.start && y < menu.start + menu.count) {
			return super.handleMouse({ ...event, y: menu.box + y - menu.start });
		}
		if (y >= menu.boxStart) return super.handleMouse({ ...event, y: y - menu.boxStart });
		return undefined;
	}

	isInputRule(row: number): boolean {
		return this.inputRules?.includes(row) ?? false;
	}

	render(width: number): string[] {
		let lines = super.render(width);
		if (!this.focused) lines = lines.map(hideCaret);
		this.menuRows = undefined;
		let boxBottom = lines.length - 1;

		// Move the @/"/" autocomplete suggestion list (files, skills, commands)
		// from below the input box to above it. The base Editor always appends
		// it after the bottom border, so detect the bottom-border line and split
		// there: everything after it is the autocomplete block.
		//
		// IMPORTANT: the border test must be strict. An earlier version allowed
		// [a-z0-9] in the pattern, which false-matched ordinary lowercase editor
		// content (e.g. typed text, skill/command names) as "the border" and
		// split at the wrong line — that was the reported bug. A real border is
		// only the '─' box-drawing char, optionally with a scroll indicator like
		// "─── ↓ 3 more ───" (arrow + digits + literal "more", still dash-framed).
		// Real content essentially never consists solely of '─'.
		if (this.isShowingAutocomplete()) {
			let borderIndex = -1;
			for (let i = lines.length - 1; i >= 0; i--) {
				const stripped = stripVTControlCharacters((lines[i] ?? "").replaceAll("\x1b_pi:c\x07", ""));
				if (BORDER_RE.test(stripped)) {
					borderIndex = i;
					break;
				}
			}
			boxBottom = borderIndex;
			if (borderIndex !== -1 && borderIndex < lines.length - 1) {
				const box = lines.slice(0, borderIndex + 1);
				const autocomplete = lines.slice(borderIndex + 1);
				const slash = this.run.slashAnywhere ? Boolean(this.currentSlashToken()) : /^\s*\/[^\s/]*$/.test(this.getText());
				const menu = [
					this.borderColor(ruleText(width, autocompleteTitle("Main", slash))),
					...autocomplete,
					truncateToWidth(this.run.slashAnywhere && slash ? "↑↓ Select · Enter/Tab: run command or stage skill · Esc Close" : autocompleteHint("Main", slash), width),
				];
				this.menuRows = { start: 1, count: autocomplete.length, box: box.length, boxStart: menu.length, offset: 0 };
				lines = [...menu, ...box];
			}
		}

		if (this.confirmAbort && this.run.isIdle()) this.confirmAbort = undefined;
		const prompt = this.confirmAbort === "inline" ? this.renderAbortPrompt(width) : [];
		if (this.menuRows) this.menuRows.offset = prompt.length;
		const boxStart = (this.menuRows?.boxStart ?? 0) + prompt.length;
		this.inputRules = boxBottom >= 2 ? [boxStart, boxStart + boxBottom] : undefined;
		const boxTop = this.menuRows?.boxStart ?? 0;
		if (boxBottom >= 2) {
			lines[boxTop] = this.withClock(lines[boxTop] ?? "", width);
			const first = lines[boxTop + 1] ?? "";
			if (first.startsWith("  ")) lines[boxTop + 1] = `${this.run.chevron?.() ?? "❯"} ${first.slice(2)}`;
		}
		const output = prompt.length ? [...prompt, ...lines] : lines;
		this.updateMarkerPreview(output.length - boxStart);
		return output;
	}

	private withClock(rule: string, width: number): string {
		const time = this.run.clock?.();
		const size = time ? visibleWidth(time) : 0;
		if (!time || !PLAIN_RULE.test(stripVTControlCharacters(rule)) || width < size + 8) return rule;
		return `${this.borderColor("─".repeat(width - size - 4))} ${time} ${this.borderColor("──")}`;
	}

	private updateMarkerPreview(rowsFromRule: number) {
		const preview = this.run.markerPreview?.();
		if (!preview) return;
		let path: string | undefined;
		if (this.focused && !this.isShowingAutocomplete()) {
			const { line, col } = this.getCursor();
			const id = markerAt(this.getLines()[line] ?? "", col);
			path = id === undefined ? undefined : this.run.imageMarkers?.pathOf(id);
		}
		preview.update(path, rowsFromRule);
	}

	private renderAbortPrompt(width: number): string[] {
		if (!this.confirmAbort || width <= 2 || this.run.isIdle()) return [];
		const heading = wrapTextWithAnsi("Abort current run?", width - 2).map((line) => `${BLUE_RAIL}\x1b[1m${line}\x1b[22m`);
		const actions = wrapTextWithAnsi("Enter to abort · Esc to keep running", width - 2).map((line) => BLUE_RAIL + line);
		return [...heading, ...actions];
	}
}

