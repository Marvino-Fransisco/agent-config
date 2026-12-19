import { InteractiveMode, ToolExecutionComponent, UserMessageComponent, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { PipeCursorEditor } from "./editor/pipe-cursor-editor.ts";
import { createSlashAnywhere } from "./editor/slash-anywhere.ts";
import { createImageMarkers } from "./editor/image-markers.ts";
import { createMarkerPreview, type MarkerPreview } from "./editor/marker-preview.ts";
import { installContextFooter } from "./footer/context-footer.ts";
import { installTopbar } from "./widget/topbar.ts";
import { createRunStats, formatClock } from "./widget/run-stats.ts";
import { registerContextCommand } from "./context.ts";
import { registerDashboard } from "./dashboard.ts";
import { registerUsageCommand } from "./usage.ts";
import { installImageFrame } from "./image-frame.ts";
import { installImageGallery } from "./image-gallery.ts";
import { installUserMessageImages } from "./user-message-images.ts";
import { registerBashCall } from "./bash-call.ts";
import { createStickyPrompt, forgetPrompts } from "./sticky-prompt.ts";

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
	let markerPreview: MarkerPreview | undefined;
	let refreshTopbar: (() => void) | undefined;
	let clockTimer: ReturnType<typeof setInterval> | undefined;
	let removeSticky: (() => void) | undefined;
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
		if (ctx.mode !== "tui") {
			removeImageFrame?.();
			removeImageGallery?.();
			removeUserImages?.();
			removeImageFrame = removeImageGallery = removeUserImages = undefined;
		}
		ctx.ui.setEditorComponent((tui, theme, kb) => {
			editor = new PipeCursorEditor({
				isIdle: ctx.isIdle,
				abort: ctx.abort,
				slashAnywhere: ctx.mode === "tui" ? createSlashAnywhere(pi, ctx) : undefined,
				imageMarkers,
				markerPreview: () => markerPreview,
				clock: ctx.mode === "tui" ? () => ctx.ui.theme.fg("muted", formatClock(Date.now())) : undefined,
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
			removeSticky?.();
			removeSticky = undefined;
			if (ctx.mode === "tui") {
				removeSticky = createStickyPrompt(tui, ctx.ui.theme);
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
	pi.on("agent_settled", () => {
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
		forgetPrompts();
		markerPreview?.dispose();
		markerPreview = undefined;
		removeImageFrame?.();
		removeImageFrame = undefined;
		removeImageGallery?.();
		removeImageGallery = undefined;
		removeUserImages?.();
		removeUserImages = undefined;
		if (ctx.mode === "tui") ctx.ui.setWorkingVisible(true);
	});
}
