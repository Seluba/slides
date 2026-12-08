import { useQuery } from "@tanstack/react-query";
import { Check, Copy, FolderOpen, Plug } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { copyToClipboard } from "~/lib/clipboard";
import { type WorkspaceStatus, getWorkspaceStatus } from "~/server/fns/status";

/** Polls the server for its workspace root and live MCP sessions. */
export function useWorkspaceStatus() {
	return useQuery({
		queryKey: ["workspace-status"],
		queryFn: () => getWorkspaceStatus(),
		refetchInterval: 4000,
		refetchOnWindowFocus: true,
	});
}

/** A session counts as active when it talked to the server within this window. */
const ACTIVE_MS = 5 * 60_000;

function Popover({
	trigger,
	children,
	align = "right",
	width = "w-[26rem]",
}: {
	trigger: (open: boolean, toggle: () => void) => ReactNode;
	children: ReactNode;
	align?: "left" | "right";
	width?: string;
}) {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		const onDown = (e: MouseEvent) => {
			if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") setOpen(false);
		};
		window.addEventListener("mousedown", onDown);
		window.addEventListener("keydown", onKey);
		return () => {
			window.removeEventListener("mousedown", onDown);
			window.removeEventListener("keydown", onKey);
		};
	}, [open]);
	return (
		<div ref={ref} className="relative">
			{trigger(open, () => setOpen((v) => !v))}
			{open ? (
				<div
					className={`absolute top-full z-50 mt-1.5 ${align === "right" ? "right-0" : "left-0"} ${width} rounded-lg border border-border-strong bg-popover p-3 text-xs shadow-xl`}
				>
					{children}
				</div>
			) : null}
		</div>
	);
}

function CopyRow({ label, value }: { label?: string; value: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="mt-1">
			{label ? <div className="mb-0.5 text-[11px] text-muted-foreground">{label}</div> : null}
			<div className="flex items-start gap-1.5 rounded-md border border-border bg-surface-2 px-2 py-1.5">
				<code className="min-w-0 flex-1 break-all font-mono text-[11px] text-foreground">{value}</code>
				<button
					type="button"
					title="Copy"
					onClick={async () => {
						if (await copyToClipboard(value)) {
							setCopied(true);
							window.setTimeout(() => setCopied(false), 1500);
						}
					}}
					className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-surface-3 hover:text-foreground"
				>
					{copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
				</button>
			</div>
		</div>
	);
}

function ago(iso: string | null, now: number): string {
	if (!iso) return "never";
	const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
	if (s < 5) return "just now";
	if (s < 60) return `${s}s ago`;
	if (s < 3600) return `${Math.round(s / 60)}m ago`;
	return `${Math.round(s / 3600)}h ago`;
}

function mcpState(status: WorkspaceStatus | undefined, now: number) {
	const sessions = status?.mcp.sessions ?? [];
	const active = sessions.filter((s) => now - Date.parse(s.lastSeenAt) < ACTIVE_MS);
	return { sessions, active };
}

/** Header pill: is the `/mcp` endpoint up, which agents are connected, and how to connect one. */
export function McpStatusButton() {
	const { data, isError } = useWorkspaceStatus();
	const now = Date.now();
	const { sessions, active } = mcpState(data, now);
	const origin = typeof window === "undefined" ? "http://127.0.0.1:4321" : window.location.origin;
	const endpoint = `${origin}/mcp`;
	const dot = isError ? "bg-destructive" : active.length > 0 ? "bg-success" : "bg-faint";
	const label = isError
		? "MCP offline"
		: active.length > 0
			? `MCP · ${active.length} agent${active.length === 1 ? "" : "s"}`
			: "MCP · waiting";

	return (
		<Popover
			trigger={(open, toggle) => (
				<button
					type="button"
					onClick={toggle}
					title="MCP connection status"
					className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium ${open ? "bg-surface-3 text-foreground" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"}`}
				>
					<span className={`size-2 rounded-full ${dot}`} />
					<span className="hidden md:inline">{label}</span>
					<Plug className="size-3.5 md:hidden" />
				</button>
			)}
		>
			<div className="mb-2 flex items-center gap-2">
				<span className={`size-2 rounded-full ${dot}`} />
				<h2 className="text-sm font-semibold">Slides MCP server</h2>
			</div>
			{isError ? (
				<p className="text-destructive">
					The viewer server is not responding, so the MCP endpoint is down too. Restart it with{" "}
					<code className="font-mono">pnpm dev</code> or <code className="font-mono">docker compose up</code>.
				</p>
			) : (
				<>
					<p className="text-muted-foreground">
						The endpoint is running inside this server. Agents that connect to it edit the files
						in <code className="font-mono">decks/</code> and this page updates live.
					</p>
					<CopyRow label="Endpoint (Streamable HTTP)" value={endpoint} />

					<div className="mt-3 mb-1 font-medium text-foreground-2">
						Connected agents ({sessions.length})
					</div>
					{sessions.length === 0 ? (
						<p className="rounded-md border border-dashed border-border-strong px-2 py-2 text-muted-foreground">
							No agent has connected since the server started. Agents connect when they start
							(Claude Code: restart it or run <code className="font-mono">/mcp</code> to reconnect).
						</p>
					) : (
						<ul className="space-y-1">
							{sessions.map((s) => {
								const live = now - Date.parse(s.lastSeenAt) < ACTIVE_MS;
								return (
									<li
										key={s.id}
										className="flex items-start gap-2 rounded-md border border-border bg-surface-2 px-2 py-1.5"
									>
										<span
											className={`mt-1 size-1.5 shrink-0 rounded-full ${live ? "bg-success" : "bg-faint"}`}
										/>
										<div className="min-w-0 flex-1">
											<div className="font-medium text-foreground">
												{s.clientName ?? "Unknown client"}
												{s.clientVersion ? (
													<span className="ml-1 font-mono text-[10px] text-muted-foreground">
														{s.clientVersion}
													</span>
												) : null}
											</div>
											<div className="font-mono text-[10px] text-muted-foreground">
												{s.requestCount} request{s.requestCount === 1 ? "" : "s"} · last seen{" "}
												{ago(s.lastSeenAt, now)}
												{s.lastToolName ? ` · last tool ${s.lastToolName} ${ago(s.lastToolAt, now)}` : ""}
											</div>
										</div>
									</li>
								);
							})}
						</ul>
					)}

					<div className="mt-3 mb-1 font-medium text-foreground-2">Connect an agent</div>
					<p className="text-muted-foreground">
						This repo's <code className="font-mono">.mcp.json</code> already points Claude Code, Cursor and
						others at the endpoint. To add it elsewhere:
					</p>
					<CopyRow label="Claude Code" value={`claude mcp add --transport http slides ${endpoint}`} />
					<CopyRow label="Codex CLI (stdio, no server needed)" value="codex mcp add slides -- pnpm --silent mcp" />
					<p className="mt-2 text-[11px] text-muted-foreground">
						Agents using the stdio server (<code className="font-mono">pnpm mcp</code>) run in their own process
						and don't appear in the list above; their edits still show up here live.
					</p>
				</>
			)}
		</Popover>
	);
}

/** Header chip: where this deck lives on disk, and that edits save immediately. */
export function DeckLocationButton({
	slug,
	slideFile,
}: {
	slug: string;
	slideFile?: string;
}) {
	const { data } = useWorkspaceStatus();
	const rel = `decks/${slug}`;
	const abs = data ? `${data.decksDir}/${slug}` : null;
	return (
		<Popover
			align="left"
			trigger={(open, toggle) => (
				<button
					type="button"
					onClick={toggle}
					title="Where this deck is saved"
					className={`hidden items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] sm:inline-flex ${open ? "bg-surface-3 text-foreground" : "bg-surface-2 text-muted-foreground hover:text-foreground"}`}
				>
					<FolderOpen className="size-3" />
					{rel}/
				</button>
			)}
		>
			<h2 className="mb-1 text-sm font-semibold">Saved as plain files</h2>
			<p className="text-muted-foreground">
				There is no save button: every change (yours here or your agent's via MCP) is written to
				disk right away. Commit the folder with git to keep versions.
			</p>
			<CopyRow label="Deck folder" value={abs ?? rel} />
			{slideFile ? <CopyRow label="Current slide" value={`${abs ?? rel}/slides/${slideFile}`} /> : null}
			<ul className="mt-2 space-y-0.5 font-mono text-[11px] text-muted-foreground">
				<li>deck.json — title, theme, slide order</li>
				<li>slides/*.html — one file per slide</li>
				<li>assets/ — images &amp; videos</li>
				<li>comments.json — review comments</li>
				<li>exports/ — PDF / PNG / HTML exports</li>
			</ul>
			{data?.containerized ? (
				<p className="mt-2 text-[11px] text-muted-foreground">
					The server runs in a container; this path is the container's view of your repo folder.
				</p>
			) : null}
		</Popover>
	);
}
