import type { OverlayHandle, ScrollView, TUI } from "@earendil-works/pi-tui";

export type ScrollState = Pick<ScrollView, "scrollTop" | "isFollowingEnd" | "scrollTo">;
type Box = { rect?: { x: number; y: number; width: number; height: number }; scrollView?: unknown; scrollContentLines?: readonly string[]; children?: Box[] };
type SelectionEvent = { button: number; release: boolean; y: number };
type ViewportHost = TUI & {
	currentLayout?: { root?: Box; primaryScrollView?: ScrollState };
	handleSelectionMouseEvent?(event: SelectionEvent): void;
};

export function transcriptViewport(tui: TUI) {
	const layout = (tui as ViewportHost).currentLayout;
	const view = layout?.primaryScrollView;
	if (!layout?.root || !view || typeof view.scrollTo !== "function" || !Number.isFinite(view.scrollTop)) return undefined;
	const stack = [layout.root];
	while (stack.length) {
		const box = stack.pop()!;
		if (box.scrollView === view && box.rect && Array.isArray(box.scrollContentLines)) return { view, rect: box.rect, lines: box.scrollContentLines };
		if (Array.isArray(box.children)) stack.push(...box.children);
	}
	return undefined;
}

export function preserveSelection(tui: TUI, handle: OverlayHandle, setAnchoring: (value: boolean) => void) {
	const host = tui as ViewportHost;
	const select = host.handleSelectionMouseEvent;
	if (typeof select !== "function" || typeof handle.getBounds !== "function") return () => handle.hide();
	const selectThroughHeader = (event: SelectionEvent) => {
		if (event.release || (event.button & 32) !== 0) return select.call(tui, event);
		const bounds = handle.getBounds();
		setAnchoring(bounds !== undefined && event.y >= bounds.row + bounds.height);
		try {
			select.call(tui, event);
		} finally {
			setAnchoring(false);
		}
	};
	host.handleSelectionMouseEvent = selectThroughHeader;
	return () => {
		if (host.handleSelectionMouseEvent === selectThroughHeader) host.handleSelectionMouseEvent = select;
		handle.hide();
	};
}
