import { stripVTControlCharacters } from "node:util";

export const DOT_WIDTH = 2;
const ZONE_PREFIX = /^(?:\x1b\]133;[ABC](?:\x07|\x1b\\))+/;
const COLORS = { pending: "\x1b[38;2;130;130;130m", success: "\x1b[32m", error: "\x1b[31m", text: "" };
export type DotStatus = keyof typeof COLORS;

let paint: (status: DotStatus, text: string) => string = (status, text) => COLORS[status] ? `${COLORS[status]}${text}\x1b[39m` : text;

export const CHEVRON = "❯";

export function chevron() {
	return paint("pending", CHEVRON);
}

const LEAD = /^((?:\x1b\][^\x07]*\x07|\x1b\[[0-9;]*m)*)/;

export function withChevron(lines: readonly string[], pad: number): string[] {
	const first = lines.findIndex((line) => stripVTControlCharacters(line).trim() !== "");
	if (first < 0) return [...lines];
	return lines.map((line, index) => {
		if (index !== first) return line;
		const lead = LEAD.exec(line)?.[1] ?? "";
		const rest = line.slice(lead.length);
		const gap = " ".repeat(pad + 2);
		return rest.startsWith(gap) ? `${lead}${" ".repeat(pad)}${chevron()} ${rest.slice(gap.length)}` : line;
	});
}

export function setDotPainter(painter: typeof paint) {
	paint = painter;
}

export const BLINK_MS = 800;

export function dotGlyph(status: DotStatus, now = Date.now()) {
	return status === "pending" && Math.floor(now / BLINK_MS) % 2 === 1 ? " " : "⏺";
}

export function withDot(lines: string[], status: DotStatus, now = Date.now()): string[] {
	const first = lines.findIndex((line) => stripVTControlCharacters(line).trim() !== "");
	if (first < 0) return lines;
	return lines.map((line, index) => {
		const zone = ZONE_PREFIX.exec(line)?.[0] ?? "";
		const rest = line.slice(zone.length);
		if (index !== first && rest === "") return line;
		return `${zone}${index === first ? `${paint(status, dotGlyph(status, now))} ` : "  "}${rest}`;
	});
}

type AssistantInstance = { outputPad?: number; setOutputPad?(padding: number): void };
type AssistantPrototype = { render(this: AssistantInstance, width: number): string[] };
const assistantMark = Symbol.for("agent-config/assistant-dots");

export function installAssistantDots(target: { prototype: object }) {
	const proto = target.prototype as AssistantPrototype & { [assistantMark]?: AssistantPrototype["render"] };
	const original = proto[assistantMark];
	if (original) proto.render = original;
	const { render } = proto;
	const patched: AssistantPrototype["render"] = function (width) {
		if (typeof this.outputPad === "number" && this.outputPad !== 0) this.setOutputPad?.(0);
		if (width <= DOT_WIDTH + 1) return render.call(this, width);
		return withDot(render.call(this, width - DOT_WIDTH), "text");
	};
	proto.render = patched;
	proto[assistantMark] = render;
	return () => {
		if (proto.render !== patched) return;
		proto.render = render;
		delete proto[assistantMark];
	};
}
