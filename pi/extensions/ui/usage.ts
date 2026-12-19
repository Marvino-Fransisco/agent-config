import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createNotes } from "../shared/panel.ts";
import { formatDuration } from "./widget/run-stats.ts";

const run = promisify(execFile);
const CLAUDE_ENDPOINT = "https://api.anthropic.com/api/oauth/usage";
const CODEX_ENDPOINT = "https://chatgpt.com/backend-api/wham/usage";
const HOUR = 3600;
const DAY = 24 * HOUR;
const CLAUDE_WINDOWS = [["five_hour", "Current session", 5 * HOUR], ["seven_day", "Current week (all models)", 7 * DAY], ["seven_day_opus", "Current week (Opus)", 7 * DAY], ["seven_day_sonnet", "Current week (Sonnet)", 7 * DAY]] as const;

type Row = { label: string; percent: number; resetsAt: number | null; windowSeconds: number | null };
type ClaudeWindow = { utilization?: unknown; resets_at?: unknown } | null | undefined;
type CodexWindow = { used_percent?: unknown; limit_window_seconds?: unknown; reset_after_seconds?: unknown } | null | undefined;
type Provider = "claude" | "codex";

const MAX_BAR = 50;
const REFRESH_MS = 60000;
const SAFE = "\x1b[38;2;105;180;255m";
const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";
const TRACK = "\x1b[48;2;64;64;64m";
const RESET_TRACK = "\x1b[49m";
const RESET = "\x1b[39m";
const MARKER = "\x1b[97m│";
const DIM = "\x1b[2m";
const RESET_DIM = "\x1b[22m";
const FILL_BG: Record<string, string> = { [SAFE]: "\x1b[48;2;105;180;255m", [YELLOW]: "\x1b[43m", [RED]: "\x1b[41m" };

export function levelColor(percent: number): string {
	if (percent >= 90) return RED;
	if (percent >= 70) return YELLOW;
	return SAFE;
}

export function paceColor(percent: number, pace: number | null): string {
	if (pace === null) return levelColor(percent);
	return percent >= 90 || percent > pace ? RED : SAFE;
}

export function pacePercent(row: Pick<Row, "resetsAt" | "windowSeconds">, now: number): number | null {
	if (row.resetsAt === null || !row.windowSeconds) return null;
	const elapsed = row.windowSeconds - (row.resetsAt - now) / 1000;
	return Math.min(100, Math.max(0, elapsed / row.windowSeconds * 100));
}

function bar(percent: number, width: number, color: string, pace: number | null): string {
	const halves = Math.round(Math.min(100, Math.max(0, percent)) / 100 * width * 2);
	const full = Math.floor(halves / 2);
	const cells: string[] = Array.from({ length: width }, (_, index) => index < full ? "█" : index === full && halves % 2 ? "▌" : " ");
	if (pace !== null && width > 0) {
		const index = Math.min(width - 1, Math.floor(pace / 100 * width));
		cells[index] = `${index < full ? FILL_BG[color] ?? "" : ""}${MARKER}${color}${TRACK}`;
	}
	return `${color}${TRACK}${cells.join("")}${RESET_TRACK}${RESET}`;
}

function paceText(row: Row, now: number): string {
	if (row.resetsAt === null || !row.windowSeconds) return "";
	const window = row.windowSeconds;
	const elapsed = Math.min(window, Math.max(0, window - (row.resetsAt - now) / 1000));
	if (window > DAY) return ` · day ${Math.min(Math.round(window / DAY), Math.floor(elapsed / DAY) + 1)} of ${Math.round(window / DAY)}`;
	const hours = Math.floor(elapsed / HOUR);
	const minutes = Math.floor((elapsed % HOUR) / 60);
	return ` · ${hours ? `${hours}h ${minutes}m` : `${minutes}m`} of ${Math.round(window / HOUR)}h`;
}

function resetText(at: number, now: number, timeZone: string): string {
	const date = new Date(Math.round(at / 60000) * 60000);
	const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone }).format(date).replace(" ", "").toLowerCase().replace(":00", "");
	const day = (value: Date) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(value);
	return `Resets ${day(date) === day(new Date(now)) ? clock : `${day(date)} at ${clock}`} (${timeZone})`;
}

function render(rows: Row[], now: number, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, barWidth = MAX_BAR): string {
	if (!rows.length) throw new Error("Usage response had no limit windows");
	return rows.map((row) => {
		const pace = pacePercent(row, now);
		const color = paceColor(row.percent, pace);
		const reset = row.resetsAt === null ? "" : `${resetText(row.resetsAt, now, timeZone)}${DIM}${paceText(row, now)}${RESET_DIM}`;
		return [row.label, `${bar(row.percent, barWidth, color, pace)} ${color}${row.percent.toFixed(0)}% used${RESET}`, reset].filter(Boolean).join("\n");
	}).join("\n\n");
}

export function formatClaudeUsage(data: Record<string, ClaudeWindow>, now = Date.now(), timeZone?: string, barWidth?: number): string {
	return render(CLAUDE_WINDOWS.flatMap(([key, label, windowSeconds]) => {
		const window = data[key];
		if (typeof window?.utilization !== "number") return [];
		const reset = typeof window.resets_at === "string" ? Date.parse(window.resets_at) : NaN;
		return [{ label, percent: window.utilization, resetsAt: Number.isNaN(reset) ? null : reset, windowSeconds }];
	}), now, timeZone, barWidth);
}

function codexLabel(seconds: unknown, fallback: string): string {
	if (seconds === 5 * HOUR) return "Current session";
	if (seconds === 7 * 24 * HOUR) return "Current week";
	return typeof seconds === "number" ? `${Math.round(seconds / HOUR)}-hour limit` : fallback;
}

export function formatCodexUsage(data: { rate_limit?: { primary_window?: CodexWindow; secondary_window?: CodexWindow } | null }, now = Date.now(), timeZone?: string, barWidth?: number): string {
	return render(([["primary_window", "Primary limit"], ["secondary_window", "Secondary limit"]] as const).flatMap(([key, fallback]) => {
		const window = data.rate_limit?.[key];
		if (typeof window?.used_percent !== "number") return [];
		const resetAfter = typeof window.reset_after_seconds === "number" ? now + window.reset_after_seconds * 1000 : null;
		return [{ label: codexLabel(window.limit_window_seconds, fallback), percent: window.used_percent, resetsAt: resetAfter, windowSeconds: typeof window.limit_window_seconds === "number" ? window.limit_window_seconds : null }];
	}), now, timeZone, barWidth);
}

export function providerFor(provider: string | undefined): Provider | undefined {
	if (provider === "anthropic" || provider === "claude-bridge") return "claude";
	if (provider === "openai" || provider === "openai-codex") return "codex";
	return undefined;
}

export function accountIdFromToken(token: string): string | undefined {
	try {
		const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, { chatgpt_account_id?: string } | undefined>;
		return claims["https://api.openai.com/auth"]?.chatgpt_account_id;
	} catch {
		return undefined;
	}
}

async function claudeCodeToken(): Promise<string> {
	const raw = process.platform === "darwin"
		? (await run("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"])).stdout
		: await readFile(join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), ".credentials.json"), "utf8");
	let oauth: { accessToken?: string; expiresAt?: number } | undefined;
	try {
		oauth = (JSON.parse(raw) as { claudeAiOauth?: { accessToken?: string; expiresAt?: number } }).claudeAiOauth;
	} catch {
		throw new Error("Claude Code credentials are unreadable; run `claude` and log in again");
	}
	if (!oauth?.accessToken) throw new Error("Claude Code is not logged in; run `claude` and log in");
	if (typeof oauth.expiresAt === "number" && oauth.expiresAt <= Date.now()) throw new Error("Claude Code token expired; open `claude` once to refresh it");
	return oauth.accessToken;
}

async function registryToken(ctx: ExtensionContext): Promise<string> {
	const auth = await ctx.modelRegistry.getApiKeyAndHeaders(ctx.model!);
	if (!auth.ok) throw new Error(auth.error);
	if (!auth.apiKey) throw new Error("No OAuth token for this provider; run /login");
	return auth.apiKey;
}

async function getJson(url: string, headers: Record<string, string>, rejected: string): Promise<unknown> {
	const response = await fetch(url, { headers: { "User-Agent": "claude-code/2.1.0", ...headers }, signal: AbortSignal.timeout(15000) });
	if (response.status === 401 || response.status === 403) throw new Error(rejected);
	if (!response.ok) throw new Error(`Usage endpoint returned HTTP ${response.status}`);
	return response.json();
}

type Formatter = (barWidth: number) => string;

async function claudeUsage(ctx: ExtensionContext): Promise<Formatter> {
	const token = ctx.model?.provider === "claude-bridge" ? await claudeCodeToken() : await registryToken(ctx);
	const data = await getJson(CLAUDE_ENDPOINT, { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20" }, "Anthropic rejected the credentials (subscription limits need an OAuth login, not an API key)");
	return (barWidth) => formatClaudeUsage(data as Record<string, ClaudeWindow>, Date.now(), undefined, barWidth);
}

async function codexUsage(ctx: ExtensionContext): Promise<Formatter> {
	const token = await registryToken(ctx);
	const accountId = accountIdFromToken(token);
	const headers: Record<string, string> = { Authorization: `Bearer ${token}`, ...(accountId ? { "ChatGPT-Account-Id": accountId } : {}) };
	const data = await getJson(CODEX_ENDPOINT, headers, `ChatGPT rejected the credentials for provider "${ctx.model?.provider}" (the usage endpoint needs a ChatGPT/Codex login such as the openai-codex provider)`);
	return (barWidth) => formatCodexUsage(data as Parameters<typeof formatCodexUsage>[0], Date.now(), undefined, barWidth);
}

type CacheEntry = { type?: string; timestamp?: string; message?: { role?: string; provider?: string; model?: string; usage?: { input?: number; cacheRead?: number; cacheWrite?: number } } };

export function cacheTtlMs(provider: string | undefined): number {
	return provider === "claude-bridge" ? 60 * 60000 : 5 * 60000;
}

export function promptCacheText(entries: CacheEntry[], model: { provider?: string; id?: string } | undefined, now = Date.now()): string {
	const calls = entries.filter((entry) => entry.type === "message" && entry.message?.role === "assistant" && entry.message.usage
		&& entry.message.provider === model?.provider && entry.message.model === model?.id);
	if (!calls.length) return "Prompt cache (main)\nNo requests yet for this model in this session";
	let input = 0, read = 0, misses = 0;
	calls.forEach((entry, index) => {
		const usage = entry.message!.usage!;
		input += (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
		read += usage.cacheRead ?? 0;
		if (index > 0 && !usage.cacheRead) misses++;
	});
	const ttl = cacheTtlMs(model?.provider);
	const last = Date.parse(calls.at(-1)!.timestamp ?? "");
	const idle = Number.isNaN(last) ? undefined : Math.max(0, now - last);
	const warm = idle !== undefined && idle < ttl;
	const state = idle === undefined ? "unknown" : `${warm ? `${SAFE}warm` : `${YELLOW}cold`}${RESET} (${ttl >= 3600000 ? "1h" : "5m"} TTL, last activity ${formatDuration(idle)} ago)`;
	const share = input ? Math.round(read / input * 100) : 0;
	return `Prompt cache (main)\n${calls.length} request${calls.length === 1 ? "" : "s"} · ${share}% of input tokens from cache · ${misses ? `${misses} miss${misses === 1 ? "" : "es"}` : "no misses"} · ${state}`;
}

function cacheSection(ctx: ExtensionContext | undefined): string {
	if (!ctx) return "";
	try { return `\n\n${promptCacheText(ctx.sessionManager.getBranch() as CacheEntry[], ctx.model)}`; }
	catch { return ""; }
}

const strip = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");

async function loadUsage(ctx: ExtensionContext): Promise<{ title: string; format: Formatter }> {
	const kind = providerFor(ctx.model?.provider);
	if (!kind) throw new Error(`No usage limits known for provider "${ctx.model?.provider ?? "none"}"; switch to a Claude or Codex model`);
	return kind === "claude" ? { title: "Claude usage", format: await claudeUsage(ctx) } : { title: "Codex usage", format: await codexUsage(ctx) };
}

export function registerUsageCommand(pi: ExtensionAPI): void {
	let panel: ReturnType<typeof createNotes> | undefined;
	let latest: ExtensionContext | undefined;
	let state: { provider: string | undefined; fetchedAt: number; loading: boolean; result?: { title: string; format: Formatter } | { error: string } } = { provider: undefined, fetchedAt: 0, loading: false };

	function load(ctx: ExtensionContext): void {
		const provider = ctx.model?.provider;
		if (state.loading || (state.provider === provider && Date.now() - state.fetchedAt < REFRESH_MS)) return;
		state = { ...state, provider, loading: true };
		loadUsage(ctx).then((result) => { state = { provider, fetchedAt: Date.now(), loading: false, result }; })
			.catch((error: unknown) => { state = { provider, fetchedAt: Date.now(), loading: false, result: { error: error instanceof Error ? error.message : String(error) } }; });
	}

	function readText(width: number): string {
		if (latest) load(latest);
		const result = state.result;
		const cache = cacheSection(latest);
		if (!result) return `Loading usage…${cache}`;
		if ("error" in result) return `${result.error}${cache}`;
		return `${result.title}${state.loading ? " (refreshing…)" : ""}\n\n${result.format(Math.max(10, Math.min(MAX_BAR, width - 12)))}${cache}`;
	}

	pi.events?.on("ui:panel:opening", (data) => { if ((data as { name: string }).name !== "usage") panel?.close(); });
	pi.on?.("session_start", (_event, ctx) => {
		panel?.close();
		panel = undefined;
		if (ctx.mode !== "tui") return;
		ctx.ui.setWidget("usage-overlay", (tui, theme) => {
			panel?.close();
			panel = createNotes(tui, theme, readText, (message) => ctx.ui.notify(message, "error"), "usage", () => pi.events?.emit("ui:panel:opening", { name: "usage" }));
			return { invalidate() {}, render: () => [] };
		});
	});
	pi.on?.("session_shutdown", () => { panel?.close(); panel = undefined; latest = undefined; });
	pi.registerCommand("usage", {
		description: "Show 5-hour and weekly subscription limit usage for the current model's provider (Claude or Codex)",
		handler: async (_args, ctx) => {
			latest = ctx;
			if (ctx.mode === "tui" && panel?.canShow()) {
				if (!panel.focus()) state = { ...state, fetchedAt: 0 };
				panel.toggle();
				return;
			}
			try {
				const { title, format } = await loadUsage(ctx);
				ctx.ui.notify(`${title}\n\n${strip(format(MAX_BAR) + cacheSection(ctx))}`);
			} catch (error) {
				ctx.ui.notify(`Usage: ${error instanceof Error ? error.message : String(error)}`, "error");
			}
		},
	});
}
