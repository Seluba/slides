import {
	ArrowDownToLine,
	ArrowUpToLine,
	ClipboardPaste,
	Copy,
	CopyPlus,
	Group,
	MessageSquarePlus,
	Scissors,
	SlidersHorizontal,
	Sparkles,
	Trash2,
	Ungroup,
} from "lucide-react";
import { ContextMenu } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { Kbd } from "~/components/ui/kbd";
import { cn } from "~/lib/utils";
import { type Command, type CommandId, COMMANDS, commandContext } from "./core/commands";
import { useEditor, useEditorStore } from "./core/EditorContext";
import { TOOLS } from "./core/tools";

const ICONS: Record<CommandId, ReactNode> = {
	cut: <Scissors />,
	copy: <Copy />,
	paste: <ClipboardPaste />,
	duplicate: <CopyPlus />,
	bringToFront: <ArrowUpToLine />,
	sendToBack: <ArrowDownToLine />,
	group: <Group />,
	ungroup: <Ungroup />,
	properties: <SlidersHorizontal />,
	delete: <Trash2 />,
};

/**
 * Right-click menu on the canvas (Claude Slides' object context menu): clipboard, duplicate,
 * order, group, comment, properties and delete for the selection. Right-clicking an object that
 * is not selected selects it first (`onTarget`); the ContextMenu key and Shift+F10 open it too.
 */
export function StageContextMenu({
	onTarget,
	onComment,
	onAskClaude,
	children,
}: {
	onTarget: (target: EventTarget) => void;
	onComment: (() => void) | undefined;
	onAskClaude?: () => void;
	children: ReactNode;
}) {
	const store = useEditorStore();
	const doc = useEditor((s) => s.doc);
	const activeSlideId = useEditor((s) => s.activeSlideId);
	const selection = useEditor((s) => s.selection);
	const preview = useEditor((s) => s.preview);
	const ctx = commandContext(store, { doc, activeSlideId, selection, preview });
	const item = (id: CommandId) => {
		const command: Command = COMMANDS[id];
		return (
			<Item
				destructive={id === "delete"}
				disabled={!ctx || !command.enabled(ctx)}
				onSelect={() => ctx && command.run(ctx)}
				shortcut={command.shortcut}
			>
				{ICONS[id]}
				{` ${command.label}`}
			</Item>
		);
	};
	return (
		<ContextMenu.Root modal={false}>
			<ContextMenu.Trigger asChild onContextMenu={(e) => onTarget(e.target)} disabled={!ctx}>
				{children}
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Content
					className="z-50 min-w-52 rounded-md border border-border bg-popover p-1 text-[13px] text-popover-foreground shadow-md outline-none"
					data-testid="stage-context-menu"
				>
					{item("cut")}
					{item("copy")}
					{item("paste")}
					{item("duplicate")}
					<Separator />
					{item("bringToFront")}
					{item("sendToBack")}
					{item("group")}
					{item("ungroup")}
					<Separator />
					<Item
						disabled={!onComment}
						onSelect={() => onComment?.()}
						shortcut={TOOLS.comment.hint}
					>
						<MessageSquarePlus /> Comment
					</Item>
					<Item disabled={!onAskClaude} onSelect={() => onAskClaude?.()} shortcut="⌘J">
						<Sparkles /> Ask your agent
					</Item>
					{item("properties")}
					<Separator />
					{item("delete")}
				</ContextMenu.Content>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	);
}

function Item({
	className,
	destructive,
	shortcut,
	children,
	...props
}: ComponentProps<typeof ContextMenu.Item> & { destructive?: boolean; shortcut?: string }) {
	return (
		<ContextMenu.Item
			className={cn(
				"flex cursor-default items-center gap-2 rounded-[4px] px-2 py-1.5 outline-none select-none data-disabled:opacity-50 data-highlighted:bg-accent [&_svg]:size-3.5 [&_svg]:text-muted-foreground",
				destructive && "text-destructive data-highlighted:bg-destructive-subtle",
				className,
			)}
			{...props}
		>
			{children}
			{shortcut ? <Kbd className="ml-auto">{shortcut}</Kbd> : null}
		</ContextMenu.Item>
	);
}

function Separator() {
	return <ContextMenu.Separator className="my-1 h-px bg-border" />;
}
