import { AssistantMessageComponent, InteractiveMode, ToolExecutionComponent, UserMessageComponent, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { PipeCursorEditor } from "./editor/pipe-cursor-editor.ts";
import { createSlashAnywhere } from "./editor/slash-anywhere.ts";
import { createImageMarkers } from "./editor/image-markers.ts";
import { createMarkerPreview, type MarkerPreview } from "./editor/marker-preview.ts";
import { installContextFooter } from "./footer/context-footer.ts";
import { installTopbar } from "./widget/topbar.ts";
import { createRunStats, formatClock } from "./widget/run-stats.ts";
import { registerContextCommand } from "./context.ts";
import { alignChat } from "./chat-layout.ts";
import { registerDashboard } from "./dashboard.ts";
import { registerUsageCommand } from "./usage.ts";
import { installImageFrame } from "./image-frame.ts";
import { installImageGallery } from "./compat/image-gallery.ts";
import { installUserMessageImages } from "./user-message-images.ts";
import { registerBashCall } from "./bash-call.ts";
import { createStickyPrompt, forgetPrompts } from "./sticky-prompt.ts";
import { BLINK_MS, installAssistantDots, setDotPainter } from "./message-dots.ts";

export default function (pi: ExtensionAPI) {
	registerContextCommand(pi);
	registerUsageCommand(pi);
	const runStats = createRunStats(pi);
	registerBashCall(pi);
	let getFooterData: ReturnType<typeof installContextFooter> | undefined;
	let editor: PipeCursorEditor | undefined;
	let removeImageFrame: (() => void) | undefined = installImageFrame();
	let removeImageGallery: (() => void) | undefined = installImageGallery(ToolExecutionComponent);
	let removeUserImages: (() => void) | undefined = installUserMessageImages(InteractiveMode, UserMessageComponent);
	let removeAssistantDots: (() => void) | undefined = installAssistantDots(AssistantMessageComponent);
	let markerPreview: MarkerPreview | undefined;
	let refreshTopbar: (() => void) | undefined;
	let clockTimer: ReturnType<typeof setInterval> | undefined;
	let restoreChat: (() => void) | undefined;
	let removeSticky: (() => void) | undefined;
	let blinkTimer: ReturnType<typeof setInterval> | undefined;
	let runningTools = 0;
	let viewTui: { requestRender(): void } | undefined;
	const imageMarkers = createImageMarkers((path) => markerPreview?.prepare(path));
	pi.on("input", async (event) => {
		if (event.source !== "interactive") return;
		const images = await imageMarkers.attach(event.text);
		if (images.length === 0) return;
		return { action: "transform", text: event.text, images: [...(event.images ?? []), ...images] };
	});
	registerDashboard(pi, () => getFooterData?.());
	pi.registerShortcut("alt+/", {
		description: "Pick a skill or command with Slash Anywhere",
		handler: async () => { await editor?.pickSlash(); },
	});
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode === "tui") {
			ctx.ui.setHiddenThinkingLabel("");
			const theme = ctx.ui.theme;
			setDotPainter((status, text) => status === "text" ? theme.fg("text", text) : theme.fg(status === "pending" ? "muted" : status, text));
		} else {
			removeImageFrame?.();
			removeImageGallery?.();
			removeUserImages?.();
			removeAssistantDots?.();
			removeImageFrame = removeImageGallery = removeUserImages = removeAssistantDots = undefined;
		}
		ctx.ui.setEditorComponent((tui, theme, kb) => {
			editor = new PipeCursorEditor({
				isIdle: ctx.isIdle,
				abort: ctx.abort,
				slashAnywhere: ctx.mode === "tui" ? createSlashAnywhere(pi, ctx) : undefined,
				imageMarkers,
				markerPreview: () => markerPreview,
				chevron: () => ctx.ui.theme.fg("muted", "❯"),
				clock: ctx.mode === "tui" ? () => `\x1b[38;2;90;175;255m${formatClock(Date.now())}\x1b[39m` : undefined,
				placeAbortPrompt: (render) => {
					const prompt = { render, handled: false };
					pi.events?.emit("ui:abort-prompt", prompt);
					return prompt.handled;
				},
			}, tui, theme, kb);
			markerPreview?.dispose();
			markerPreview = ctx.mode === "tui" ? createMarkerPreview(tui, editor) : undefined;
			if (clockTimer) clearInterval(clockTimer);
			clockTimer = undefined;
			restoreChat?.();
			restoreChat = ctx.mode === "tui" ? alignChat(tui) : undefined;
			removeSticky?.();
			removeSticky = undefined;
			if (ctx.mode === "tui") {
				removeSticky = createStickyPrompt(tui, ctx.ui.theme);
				viewTui = tui;
				let shown = formatClock(Date.now());
				clockTimer = setInterval(() => {
					const time = formatClock(Date.now());
					if (time !== shown) { shown = time; tui.requestRender(); }
				}, 5000);
				clockTimer.unref?.();
			}
			return editor;
		});
		getFooterData = installContextFooter(ctx);
		if (ctx.mode === "tui") runStats.install(ctx);
		refreshTopbar = installTopbar(ctx, getFooterData);
	});
	pi.on("agent_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		refreshTopbar?.();
		const request = { available: false };
		pi.events?.emit("task-memory:footer:available", request);
		ctx.ui.setWorkingVisible(!request.available);
	});
	const stopBlink = () => {
		if (blinkTimer) clearInterval(blinkTimer);
		blinkTimer = undefined;
	};
	pi.on("tool_execution_start", () => {
		runningTools++;
		if (blinkTimer) return;
		blinkTimer = setInterval(() => viewTui?.requestRender(), BLINK_MS);
		blinkTimer.unref?.();
	});
	pi.on("tool_execution_end", () => {
		runningTools = Math.max(0, runningTools - 1);
		if (runningTools === 0) stopBlink();
	});
	pi.on("agent_settled", () => {
		runningTools = 0;
		stopBlink();
		editor?.clearAbortConfirmation();
		refreshTopbar?.();
	});
	pi.on("session_shutdown", (_event, ctx) => {
		editor = undefined;
		refreshTopbar = undefined;
		if (clockTimer) clearInterval(clockTimer);
		clockTimer = undefined;
		removeSticky?.();
		removeSticky = undefined;
		restoreChat?.();
		restoreChat = undefined;
		forgetPrompts();
		stopBlink();
		runningTools = 0;
		viewTui = undefined;
		markerPreview?.dispose();
		markerPreview = undefined;
		removeImageFrame?.();
		removeImageFrame = undefined;
		removeImageGallery?.();
		removeImageGallery = undefined;
		removeUserImages?.();
		removeUserImages = undefined;
		removeAssistantDots?.();
		removeAssistantDots = undefined;
		if (ctx.mode === "tui") ctx.ui.setWorkingVisible(true);
	});
}
