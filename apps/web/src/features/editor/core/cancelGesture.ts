/** Escape cancels a running drag before the editor's Escape shortcut sees it; returns the remover. */
export function cancelOnEscape(cancel: () => void): () => void {
	const onKey = (e: KeyboardEvent) => {
		if (e.key !== "Escape") return;
		e.preventDefault();
		e.stopImmediatePropagation();
		remove();
		cancel();
	};
	const remove = () => window.removeEventListener("keydown", onKey, true);
	window.addEventListener("keydown", onKey, true);
	return remove;
}
