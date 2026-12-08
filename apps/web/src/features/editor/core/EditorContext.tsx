import { type ReactNode, createContext, useContext } from "react";
import { type EditorState, type EditorStore, isReadOnly, useEditorState } from "./store";

const Ctx = createContext<EditorStore | null>(null);

export function EditorProvider({ store, children }: { store: EditorStore; children: ReactNode }) {
	return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useEditorStore(): EditorStore {
	const store = useContext(Ctx);
	if (!store) throw new Error("EditorProvider missing");
	return store;
}

export function useEditor<T>(selector: (s: EditorState) => T): T {
	return useEditorState(useEditorStore(), selector);
}

/** One gate for every editing affordance (always false here: no read-only version preview). */
export function useReadOnly(): boolean {
	return useEditor(isReadOnly);
}
