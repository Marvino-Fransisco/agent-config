import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";

const BLUE = "\x1b[38;2;90;175;255m";
const DIM = "\x1b[38;2;130;130;130m";
const RESET = "\x1b[39m";
const TICK_MS = 1000;
const TIP_ROTATE_MS = 30000;

export const TIPS = [
	"Press Alt+/ to pick a command or skill without losing your draft",
	"Press Alt+J or run /jobs to watch background servers and builds",
	"Press / inside the jobs panel to search logs, typos and related words included",
	"Run /tutor for a read-only side chat; Shift+Tab switches between Tutor and Main",
	"Press Shift+↑ or Shift+↓ to change the thinking level",
	"Press Ctrl+Shift+↑ or Ctrl+Shift+↓ to jump between prompts in fullscreen",
	"Run /prompt to see the last message you sent from Main",
	"Run /task to see the active task; Ctrl+Alt+T focuses its notes for scrolling",
	"Run /context to see what is filling the context window",
	"Run /usage to check your 5-hour and weekly subscription limits",
	"Run /skill:brainstorm <idea> to align on a change before coding",
	"Run /decision to review confirmed brainstorm decisions and coverage",
	"Run /skill:spec <request> to draft a Markdown spec",
	"Run /glossary <term> to look up a project term or alias",
	"Run /memory to browse long-term global and project notes",
	"Run /skill:teach <topic> to build a learning workspace",
	"Press Esc right after sending to pull the message back into the editor",
	"Press Ctrl+V to paste a clipboard image as [image #n]",
	"Click an image thumbnail in a tool result to enlarge it",
];

export type RunUsage = { input: number; output: number; cacheRead: number; cacheWrite: number };
export type RunState = { startedAt: number; startup?: number | "waiting"; endedAt?: number; aborted: boolean; usage: RunUsage; tip: number };

export function formatDuration(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	if (h) return `${h}h ${m}m ${s}s`;
	if (m) return `${m}m ${s}s`;
	return `${s}s`;
}

export function formatTokens(n: number): string {
	if (n < 1000) return `${n}`;
	if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
	return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function formatClock(ms: number, timeZone?: string): string {
	return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(new Date(ms));
}

export type RunStatsView = { phaseLabel?: string; summary?: string; tip?: string };

export function runStatsView(state: RunState | undefined, now: number, timeZone?: string): RunStatsView {
	if (!state) return {};
	const { usage } = state;
	const elapsed = formatDuration((state.endedAt ?? now) - state.startedAt);
	const input = usage.input + usage.cacheRead + usage.cacheWrite;
	const verb = state.aborted ? "Stopped after" : "Done in";
	const parts = state.endedAt === undefined
		? [elapsed]
		: [`${verb} ${elapsed}`, `${state.aborted ? "stopped" : "done"} ${formatClock(state.endedAt, timeZone)}`];
	let phaseLabel: string | undefined;
	if (state.startup === "waiting") phaseLabel = "waiting for response";
	else if (state.startup) phaseLabel = `preparing ${state.startup} image${state.startup === 1 ? "" : "s"}`;
	if (!phaseLabel) parts.push(`↑ ${formatTokens(input)} in`, `↓ ${formatTokens(usage.output)} out`);
	if (usage.cacheRead > 0 && input > 0) parts.push(`${Math.round(usage.cacheRead / input * 100)}% cached`);
	const summary = `${DIM}(${BLUE}${parts.join(`${DIM} · ${BLUE}`)}${DIM})${RESET}`;
	if (state.endedAt !== undefined) return { summary };
	const tip = TIPS[(state.tip + Math.floor((now - state.startedAt) / TIP_ROTATE_MS)) % TIPS.length];
	return { phaseLabel, summary, tip: `  ⎿ Tip: ${tip}` };
}

type AssistantUsage = { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };

export function createRunStats(pi: ExtensionAPI, clock: () => number = Date.now, pickTip: () => number = () => Math.floor(Math.random() * TIPS.length), timeZone?: string) {
	let state: RunState | undefined;
	let changed: (() => void) | undefined;
	const notify = () => {
		changed?.();
		pi.events?.emit("ui:status-lines:changed", {});
	};
	const view = () => runStatsView(state, clock(), timeZone);
	const lines = (width: number, muted: (text: string) => string = (text) => text) => {
		const { phaseLabel, summary, tip } = view();
		if (width <= 0) return [];
		return [phaseLabel ? `${phaseLabel} ${summary}` : summary, tip === undefined ? undefined : muted(tip)].filter((line): line is string => line !== undefined).map((line) => truncateToWidth(line, width, "…"));
	};

	pi.events?.on("ui:status-lines", (data) => {
		const request = data as { phaseLabel?: string; suffix?: string; lines: string[] };
		const { phaseLabel, summary, tip } = view();
		if (phaseLabel) request.phaseLabel = phaseLabel;
		if (summary) request.suffix = ` ${summary}`;
		if (tip) request.lines.push(tip);
	});
	const start = (images?: number) => {
		state = { startedAt: clock(), startup: images, aborted: false, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, tip: pickTip() };
		notify();
	};
	pi.on("before_agent_start", (event) => {
		if (typeof state?.startup === "number") state = undefined;
		if (event.messageType !== "user" || !event.images?.length || (state && state.endedAt === undefined)) return;
		start(event.images.length);
	});
	pi.on("agent_start", () => {
		if (!state || state.endedAt !== undefined) return start();
		if (typeof state.startup !== "number") return;
		state.startup = "waiting";
		notify();
	});
	pi.on("message_update", ({ assistantMessageEvent }) => {
		if (state?.startup !== "waiting" || assistantMessageEvent.type === "start") return;
		state.startup = undefined;
		notify();
	});
	pi.on("message_end", (event) => {
		const message = (event as { message?: { role?: string; usage?: AssistantUsage; stopReason?: string } }).message;
		if (!state || state.endedAt !== undefined || message?.role !== "assistant" || !message.usage) return;
		state.startup = undefined;
		const u = message.usage;
		state.usage.input += u.input ?? 0;
		state.usage.output += u.output ?? 0;
		state.usage.cacheRead += u.cacheRead ?? 0;
		state.usage.cacheWrite += u.cacheWrite ?? 0;
		if (message.stopReason === "aborted") state.aborted = true;
		notify();
	});
	pi.on("agent_settled", (event) => {
		if (!state || state.endedAt !== undefined) return;
		state.startup = undefined;
		if (event.aborted) state.aborted = true;
		state.endedAt = clock();
		notify();
	});
	pi.on("session_shutdown", () => { state = undefined; });

	return {
		lines,
		view,
		install(ctx: ExtensionContext) {
			state = undefined;
			ctx.ui.setWidget("run-stats", (tui, theme) => {
				const timer = setInterval(() => {
					if (!state || state.endedAt !== undefined) return;
					if (typeof state.startup === "number" && ctx.isIdle()) {
						state = undefined;
						notify();
					} else tui.requestRender();
				}, TICK_MS);
				timer.unref?.();
				changed = () => tui.requestRender();
				return {
					dispose() { clearInterval(timer); changed = undefined; },
					invalidate() {},
					render(width: number): string[] {
						const request = { available: false };
						pi.events?.emit("task-memory:footer:available", request);
						return request.available ? [] : lines(width, (text) => theme.fg("muted", text));
					},
				};
			}, { placement: "aboveEditor" });
		},
	};
}
