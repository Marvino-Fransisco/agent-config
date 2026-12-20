import { ScrollView, VStack, type Component, type TUI } from "@earendil-works/pi-tui";

export class BottomAlignedChat extends VStack {
	constructor(view: ScrollView) {
		super([
			{ component: { render: () => [], invalidate() {} }, basis: 0, grow: 1 },
			{ component: view, shrink: 1, minSize: 1 },
		]);
	}
}

export function alignChat(tui: TUI) {
	const host = tui as TUI & { layoutRoot?: Component; setLayoutRoot(root: Component): void };
	const root = host.layoutRoot;
	if (tui.mode !== "fullscreen" || !(root instanceof VStack) || root.children.length !== 2) return () => {};
	const [view, dock] = root.children;
	if (!(view instanceof ScrollView) || !view.primary || !(dock instanceof VStack)) return () => {};
	const aligned = new VStack([
		{ component: new BottomAlignedChat(view), basis: 0, grow: 1, minSize: 1 },
		{ component: dock, shrink: 1, minSize: 1 },
	]);
	host.setLayoutRoot(aligned);
	return () => {
		if (host.layoutRoot === aligned) host.setLayoutRoot(root);
	};
}
