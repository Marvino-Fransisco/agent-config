import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { PipeCursorEditor } from "./editor/pipe-cursor-editor.ts";
import { createSlashAnywhere } from "./editor/slash-anywhere.ts";
import { installContextFooter } from "./footer/context-footer.ts";
import { installTopbar } from "./widget/topbar.ts";
import { registerContextCommand } from "./context.ts";
import { registerDashboard } from "./dashboard.ts";
import { registerUsageCommand } from "./usage.ts";
import { installImageFrame, installImagePreview } from "./image-preview.ts";

export default function (pi: ExtensionAPI) {
	registerContextCommand(pi);
	registerUsageCommand(pi);
	let getFooterData: ReturnType<typeof installContextFooter> | undefined;
	let editor: PipeCursorEditor | undefined;
	let imagePreview: ReturnType<typeof installImagePreview>;
	let removeImageFrame: (() => void) | undefined;
	pi.registerCommand("image-preview", {
		description: "Enlarge the last visible inline image",
		handler: async (_args, ctx) => {
			if (imagePreview) await imagePreview.openVisible();
			else ctx.ui.notify("Image preview needs fullscreen mode and Kitty graphics", "info");
		},
	});
	registerDashboard(pi, () => getFooterData?.());
	pi.registerShortcut("alt+/", {
		description: "Pick a skill or command with Slash Anywhere",
		handler: async () => { await editor?.pickSlash(); },
	});
	pi.on("session_start", (_event, ctx) => {
		removeImageFrame?.();
		removeImageFrame = ctx.mode === "tui" ? installImageFrame() : undefined;
		ctx.ui.setEditorComponent((tui, theme, kb) => {
			imagePreview?.dispose();
			imagePreview = ctx.mode === "tui" ? installImagePreview(tui, ctx) : undefined;
			editor = new PipeCursorEditor({
				isIdle: ctx.isIdle,
				abort: ctx.abort,
				slashAnywhere: ctx.mode === "tui" ? createSlashAnywhere(pi, ctx) : undefined,
				placeAbortPrompt: (render) => {
					const prompt = { render, handled: false };
					pi.events?.emit("ui:abort-prompt", prompt);
					return prompt.handled;
				},
			}, tui, theme, kb);
			return editor;
		});
		getFooterData = installContextFooter(ctx);
		installTopbar(ctx, getFooterData);
	});
	pi.on("agent_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		const request = { available: false };
		pi.events?.emit("task-memory:footer:available", request);
		ctx.ui.setWorkingVisible(!request.available);
	});
	pi.on("agent_settled", () => editor?.clearAbortConfirmation());
	pi.on("session_shutdown", (_event, ctx) => {
		editor = undefined;
		imagePreview?.dispose();
		imagePreview = undefined;
		removeImageFrame?.();
		removeImageFrame = undefined;
		if (ctx.mode === "tui") ctx.ui.setWorkingVisible(true);
	});
}
