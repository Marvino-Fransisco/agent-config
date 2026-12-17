import type { ExtensionContext, ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const BLUE = "\x1b[38;2;90;175;255m";
const WHITE = "\x1b[97m";
const RESET = "\x1b[0m";

export function installTopbar(ctx: ExtensionContext, getFooterData: () => ReadonlyFooterDataProvider | undefined): void {
	ctx.ui.setWidget(
		"topbar",
		(tui) => {
			const unsub = getFooterData()?.onBranchChange(() => tui.requestRender());
			const home = process.env.HOME || process.env.USERPROFILE;
			let cached: { key: string; lines: string[] } | undefined;
			return {
				dispose: unsub,
				invalidate() { cached = undefined; },
				render(width: number): string[] {
					const cwd = ctx.sessionManager.getCwd();
					const branch = getFooterData()?.getGitBranch();
					const id = ctx.model?.id || "no-model";
					const level = ctx.model?.reasoning ? ctx.thinkingLevel || "off" : "";
					const key = `${width}\0${cwd}\0${branch}\0${id}\0${level}`;
					if (cached?.key === key) return cached.lines;
					let pwd = home && cwd.startsWith(home) ? `~${cwd.slice(home.length)}` : cwd;
					if (branch) pwd = `${pwd} (${branch})`;
					const model = level ? `${id} • ${level === "off" ? "thinking off" : level}` : id;
					const right = truncateToWidth(BLUE + model + RESET, Math.max(0, width - 1), BLUE + "..." + RESET);
					const pwdLine = truncateToWidth(WHITE + pwd + RESET, Math.max(0, width - visibleWidth(right) - 1), WHITE + "..." + RESET);
					const lines = [pwdLine + " ".repeat(Math.max(0, width - visibleWidth(pwdLine) - visibleWidth(right))) + right];
					cached = { key, lines };
					return lines;
				},
			};
		},
		{ placement: "belowEditor" },
	);
}
