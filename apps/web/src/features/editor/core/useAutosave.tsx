import {
	type ComponentProps,
	useEffect,
	useLayoutEffect,
	useState,
	useSyncExternalStore,
} from "react";
import { Input } from "~/components/ui/input";
import { Autosave } from "./autosave";
import { useEditorStore } from "./EditorContext";

export function useAutosave<T>(
	value: T,
	save: (value: T) => Promise<boolean | void> | boolean | void,
) {
	const store = useEditorStore();
	const [task] = useState(() => new Autosave<T>(save));
	useLayoutEffect(() => {
		task.setSave(save);
	}, [task, save]);
	const snapshot = useSyncExternalStore(task.subscribe, task.getSnapshot, task.getSnapshot);
	useEffect(() => store.registerAutosave(task), [store, task]);
	return {
		value: snapshot.status === "idle" ? value : snapshot.value,
		status: snapshot.status,
		setValue: task.setValue,
		flush: task.flush,
		cancel: task.cancel,
		/** For the field: leaving it saves now and ends the undo step; Escape drops the draft. */
		onBlur: () => {
			void task.flush();
			store.sealGroup();
		},
		onKeyDown: (e: { key: string }) => {
			if (e.key === "Escape") task.cancel();
		},
	};
}

export function AutosaveInput({
	value,
	onSave,
	onBlur,
	onKeyDown,
	...props
}: Omit<ComponentProps<typeof Input>, "value" | "defaultValue" | "onChange"> & {
	value: string;
	onSave: (value: string) => Promise<boolean | void> | boolean | void;
}) {
	const draft = useAutosave(value, onSave);
	return (
		<Input
			{...props}
			value={draft.value}
			onChange={(e) => draft.setValue(e.target.value)}
			onBlur={(e) => {
				draft.onBlur();
				onBlur?.(e);
			}}
			onKeyDown={(e) => {
				draft.onKeyDown(e);
				onKeyDown?.(e);
				if (e.key === "Enter" && !e.defaultPrevented) e.currentTarget.blur();
			}}
		/>
	);
}
