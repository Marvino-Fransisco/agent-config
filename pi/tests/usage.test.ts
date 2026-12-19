import assert from "node:assert/strict";
import test from "node:test";
import { accountIdFromToken, formatClaudeUsage, formatCodexUsage, levelColor, paceColor, pacePercent, promptCacheText, providerFor } from "../extensions/ui/usage.ts";

test("claude usage renders bar with pace marker, percent used, absolute reset and pace text", () => {
	const now = Date.parse("2026-11-03T00:00:00Z");
	const text = formatClaudeUsage({ five_hour: { utilization: 15, resets_at: "2026-11-03T02:30:00Z" }, seven_day: { utilization: 75, resets_at: "2026-11-07T20:59:59Z" }, seven_day_sonnet: { utilization: 95, resets_at: null }, seven_day_opus: null }, now, "Asia/Jakarta");
	assert.match(text, /^Current session\n\x1b\[38;2;105;180;255m\x1b\[48;2;64;64;64m█{7}▌ {17}\x1b\[97m│\x1b\[38;2;105;180;255m\x1b\[48;2;64;64;64m {24}\x1b\[49m\x1b\[39m \x1b\[38;2;105;180;255m15% used/);
	assert.match(text, /Resets 9:30am \(Asia\/Jakarta\)\x1b\[2m · 2h 30m of 5h/);
	assert.match(text, /Current week \(all models\)\n\x1b\[31m.*\x1b\[41m\x1b\[97m│.*75% used.*\nResets Nov 8 at 4am \(Asia\/Jakarta\)\x1b\[2m · day 3 of 7/);
	assert.match(text, /Current week \(Sonnet\)\n\x1b\[31m[^│]*95% used\x1b\[39m$/);
	assert.doesNotMatch(text, /Opus/);
});

test("level color thresholds", () => {
	assert.equal(levelColor(69.9), "\x1b[38;2;105;180;255m");
	assert.equal(levelColor(70), "\x1b[33m");
	assert.equal(levelColor(90), "\x1b[31m");
});

test("pace marks usage above the elapsed share of the window as danger", () => {
	assert.equal(pacePercent({ resetsAt: 3_600_000, windowSeconds: 4 * 3600 }, 0), 75);
	assert.equal(pacePercent({ resetsAt: null, windowSeconds: 3600 }, 0), null);
	assert.equal(paceColor(50, 75), "\x1b[38;2;105;180;255m");
	assert.equal(paceColor(80, 75), "\x1b[31m");
	assert.equal(paceColor(92, 99), "\x1b[31m");
	assert.equal(paceColor(75, null), "\x1b[33m");
});

test("codex usage labels windows by length", () => {
	const now = Date.parse("2026-11-03T00:00:00Z");
	const text = formatCodexUsage({ rate_limit: { primary_window: { used_percent: 85, limit_window_seconds: 18000, reset_after_seconds: 3600 }, secondary_window: { used_percent: 9, limit_window_seconds: 604800, reset_after_seconds: 90000 } } }, now, "UTC");
	assert.match(text, /Current session\n.*85% used.*\nResets 1am \(UTC\)\x1b\[2m · 4h 0m of 5h/);
	assert.match(text, /Current week\n.*9% used.*\nResets Nov 4 at 1am \(UTC\)\x1b\[2m · day 6 of 7/);
});

test("usage rejects a response without windows", () => {
	assert.throws(() => formatClaudeUsage({}), /no limit windows/);
	assert.throws(() => formatCodexUsage({ rate_limit: null }), /no limit windows/);
});

test("provider detection and account id extraction", () => {
	assert.equal(providerFor("claude-bridge"), "claude");
	assert.equal(providerFor("anthropic"), "claude");
	assert.equal(providerFor("openai-codex"), "codex");
	assert.equal(providerFor("google"), undefined);
	const payload = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acc-1" } })).toString("base64url");
	assert.equal(accountIdFromToken(`h.${payload}.s`), "acc-1");
	assert.equal(accountIdFromToken("garbage"), undefined);
});

test("prompt cache summary counts requests, cache share, misses and warmth", () => {
	const model = { provider: "claude-bridge", id: "opus" };
	const call = (at: string, usage: object, id = "opus") => ({ type: "message", timestamp: at, message: { role: "assistant", provider: "claude-bridge", model: id, usage } });
	const entries = [
		call("2026-12-19T10:00:00Z", { input: 100, cacheRead: 0, cacheWrite: 900 }),
		{ type: "message", message: { role: "user" } },
		call("2026-12-19T10:01:00Z", { input: 10, cacheRead: 990, cacheWrite: 0 }),
		call("2026-12-19T10:02:00Z", { input: 50, cacheRead: 0, cacheWrite: 950 }),
		call("2026-12-19T10:03:00Z", { input: 1, cacheRead: 1, cacheWrite: 0 }, "haiku"),
	];
	const strip = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, "");
	assert.equal(strip(promptCacheText(entries, model, Date.parse("2026-12-19T10:16:34Z"))), "Prompt cache (main)\n3 requests · 33% of input tokens from cache · 1 miss · warm (1h TTL, last activity 14m 34s ago)");
	assert.match(strip(promptCacheText(entries, { provider: "anthropic", id: "opus" }, 0)), /No requests yet/);
	assert.match(strip(promptCacheText(entries, model, Date.parse("2026-12-19T11:30:00Z"))), /· cold \(1h TTL, last activity 1h 28m 0s ago\)$/);
});
