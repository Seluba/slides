import type { CSSProperties, ReactNode } from "react";
import {
	type Element,
	type Point,
	type RichText,
	type Slide,
	YOUTUBE_VIDEO_ID,
} from "@slides/deck-model";
import {
	type Resolver,
	elementBaseCss,
	fillToCss,
	insetsToCss,
	layoutToCss,
	typographyToCss,
} from "./styles";
import { shapePath, strokeDashArray } from "./shapes";
import { roughPolygonPaths, roughPolylinePath, sketchOptions } from "./rough";
import { CodeBlock } from "./code";
import { DiagramBlock } from "./diagram";
import { renderIcon } from "./icons";

export interface ElementProps {
	slide: Slide;
	element: Element;
	resolver: Resolver;
	/** Marks selectable targets for the editor overlay; the renderer itself never reads selection. */
	dataAttributes?: (el: Element) => Record<string, string>;
	/** Playback hook: extra inline style per element (e.g. hidden before its build step). */
	elementStyle?: (el: Element) => CSSProperties | undefined;
	/**
	 * Mount real players for video elements. Off by default: every surface that does not
	 * opt in (editor, thumbnails, static HTML) draws a placeholder and loads nothing.
	 */
	mediaPlayback?: boolean;
	/**
	 * With `mediaPlayback`, whether a video is currently shown (e.g. its build step has
	 * run). Returning false swaps the player for the placeholder, unmounting it so audio stops.
	 */
	mediaVisible?: (el: Element) => boolean;
	/**
	 * Which highlight step a code element shows (index into its `highlights`). Defaults to
	 * 0, the emphasis drawn on the slide itself; the presenter advances it with Next.
	 */
	codeStep?: (el: Element) => number | undefined;
}

export function ElementView({ element: el, ...shared }: ElementProps): ReactNode {
	const { slide, resolver, elementStyle, dataAttributes } = shared;
	const shown = el.visible && (shared.mediaVisible?.(el) ?? true);
	// A hidden container or group hides its subtree, so its videos must not keep playing.
	const children = shown ? shared : { ...shared, mediaPlayback: false };
	const base = { ...elementBaseCss(el, resolver), ...(elementStyle?.(el) ?? {}) };
	const data = { "data-id": el.id, "data-type": el.type, ...(dataAttributes?.(el) ?? {}) };
	switch (el.type) {
		case "text":
			return (
				<div
					{...data}
					style={{
						...base,
						...typographyToCss(el.typography, resolver),
						padding: insetsToCss(el.padding),
						overflowWrap: "break-word",
						whiteSpace: "pre-wrap",
					}}
				>
					<RichTextView text={el.text} resolver={resolver} />
				</div>
			);
		case "container":
			return (
				<div
					{...data}
					style={{
						...base,
						...layoutToCss(el.layout),
						position: base.position,
						padding: insetsToCss(el.padding),
					}}
				>
					{el.childIds.map((id) => {
						const child = slide.elements[id];
						return child ? (
							<ElementView key={id} {...children} element={child} />
						) : null;
					})}
				</div>
			);
		case "group":
			return (
				<div {...data} data-group="" style={{ ...base, position: base.position }}>
					{el.childIds.map((id) => {
						const child = slide.elements[id];
						return child ? (
							<ElementView key={id} {...children} element={child} />
						) : null;
					})}
				</div>
			);
		case "shape": {
			if (el.shape === "rect" || el.shape === "rounded")
				return <div {...data} style={base} />;
			if (el.shape === "ellipse")
				return <div {...data} style={{ ...base, borderRadius: "50%" }} />;
			const { background: _bg, border: _b, borderRadius: _r, ...rest } = base;
			const fill = fillToCss(el.style.fill, resolver);
			const stroke = el.style.border ? resolver.color(el.style.border.color) : "none";
			return (
				<svg
					{...data}
					style={{ ...rest, overflow: "visible" }}
					viewBox="0 0 100 100"
					preserveAspectRatio="none"
					aria-hidden
				>
					<path
						d={shapePath(el.shape)}
						fill={
							fill.startsWith("linear") || fill.startsWith("radial")
								? "currentColor"
								: fill
						}
						stroke={stroke}
						strokeWidth={el.style.border?.width ?? 0}
						strokeDasharray={strokeDashArray(el.style.border)}
						strokeLinecap={el.shape === "line" ? "butt" : undefined}
						vectorEffect="non-scaling-stroke"
					/>
				</svg>
			);
		}
		case "connector": {
			const { background: _bg, border: _b, ...rest } = base;
			const color = el.style.border ? resolver.color(el.style.border.color) : "#000000";
			const width = el.style.border?.width ?? 2;
			const dash = strokeDashArray(el.style.border ?? { width, style: "solid" });
			const markerId = `m-${el.id}`;
			if (el.sketch && el.sketch !== "architect") {
				// Hand-drawn: the route and both heads are sketched strokes seeded by the element id.
				const points = connectorPoints(el.x1, el.y1, el.x2, el.y2, el.route);
				const opts = { seed: el.id, ...sketchOptions(el.sketch) };
				const heads = [
					{ head: el.headStart, tip: points[0]!, from: points[1]!, key: "start" },
					{
						head: el.headEnd,
						tip: points[points.length - 1]!,
						from: points[points.length - 2]!,
						key: "end",
					},
				];
				return (
					<svg
						{...data}
						data-sketch={el.sketch}
						style={{ ...rest, overflow: "visible" }}
						aria-hidden
					>
						<path
							d={roughPolylinePath(points, opts)}
							fill="none"
							stroke={color}
							strokeWidth={width}
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeDasharray={dash}
						/>
						{heads.map(({ head, tip, from, key }) => {
							if (head === "none") return null;
							const tri = arrowHead(tip, from, width);
							const headOpts = { ...opts, seed: `${el.id}:${key}` };
							if (head === "open")
								return (
									<path
										key={key}
										d={roughPolylinePath([tri[1]!, tri[0]!, tri[2]!], headOpts)}
										fill="none"
										stroke={color}
										strokeWidth={width}
										strokeLinecap="round"
										strokeLinejoin="round"
									/>
								);
							const poly = roughPolygonPaths(tri, headOpts);
							return (
								<g key={key}>
									<path d={poly.fill} fill={color} stroke="none" />
									<path
										d={poly.stroke}
										fill="none"
										stroke={color}
										strokeWidth={width}
										strokeLinecap="round"
										strokeLinejoin="round"
									/>
								</g>
							);
						})}
					</svg>
				);
			}
			const d = connectorPath(el.x1, el.y1, el.x2, el.y2, el.route);
			return (
				<svg
					{...data}
					data-sketch="architect"
					style={{ ...rest, overflow: "visible" }}
					aria-hidden
				>
					<defs>
						<marker
							id={`${markerId}-end`}
							viewBox="0 0 10 10"
							refX="9"
							refY="5"
							markerWidth={6}
							markerHeight={6}
							orient="auto-start-reverse"
						>
							<path
								d="M 0 0 L 10 5 L 0 10 z"
								fill={el.headEnd === "filled" ? color : "none"}
								stroke={color}
								strokeWidth={el.headEnd === "open" ? 1.5 : 0}
							/>
						</marker>
						<marker
							id={`${markerId}-start`}
							viewBox="0 0 10 10"
							refX="9"
							refY="5"
							markerWidth={6}
							markerHeight={6}
							orient="auto-start-reverse"
						>
							<path
								d="M 0 0 L 10 5 L 0 10 z"
								fill={el.headStart === "filled" ? color : "none"}
								stroke={color}
								strokeWidth={el.headStart === "open" ? 1.5 : 0}
							/>
						</marker>
					</defs>
					<path
						d={d}
						fill="none"
						stroke={color}
						strokeWidth={width}
						strokeDasharray={dash}
						markerEnd={el.headEnd === "none" ? undefined : `url(#${markerId}-end)`}
						markerStart={
							el.headStart === "none" ? undefined : `url(#${markerId}-start)`
						}
					/>
				</svg>
			);
		}
		case "icon": {
			const color =
				el.style.fill.kind === "solid"
					? resolver.color(el.style.fill.color)
					: "currentColor";
			const { background: _bg, ...rest } = base;
			return (
				<div
					{...data}
					data-icon={el.iconName}
					style={{
						...rest,
						color,
						display: el.visible ? "flex" : "none",
						alignItems: "center",
						justifyContent: "center",
					}}
				>
					{renderIcon(el.iconName, el.strokeWidth)}
				</div>
			);
		}
		case "image": {
			const url = resolver.assetUrl(el.assetId);
			return (
				<div {...data} style={{ ...base, overflow: "hidden" }}>
					{url ? (
						<img
							src={url}
							alt={el.alt}
							draggable={false}
							style={{
								width: "100%",
								height: "100%",
								objectFit: el.fit,
								objectPosition: `${el.focalPoint.x * 100}% ${el.focalPoint.y * 100}%`,
								display: "block",
							}}
						/>
					) : null}
				</div>
			);
		}
		case "svg": {
			const url = resolver.assetUrl(el.assetId);
			return (
				<div {...data} style={{ ...base, overflow: "hidden" }}>
					{url ? (
						<img
							src={url}
							alt={el.alt}
							draggable={false}
							style={{ width: "100%", height: "100%", display: "block" }}
						/>
					) : null}
				</div>
			);
		}
		case "video": {
			const playing = shared.mediaPlayback === true && shown;
			const label = el.alt || el.name || "Video";
			const frame: CSSProperties = {
				...base,
				overflow: "hidden",
				background: base.background ?? "#0e0e11",
			};
			const fill: CSSProperties = {
				width: "100%",
				height: "100%",
				display: "block",
				border: 0,
			};
			if (playing && el.source.kind === "upload") {
				const url = resolver.assetUrl(el.source.assetId);
				if (url)
					return (
						<div {...data} data-media="player" style={frame}>
							{/* oxlint-disable-next-line jsx-a11y/media-has-caption -- uploaded videos carry no caption track */}
							<video
								key={url}
								src={url}
								controls
								playsInline
								preload="metadata"
								aria-label={label}
								style={{ ...fill, objectFit: el.fit }}
							/>
						</div>
					);
			}
			if (playing && el.source.kind === "youtube" && YOUTUBE_VIDEO_ID.test(el.source.videoId))
				return (
					<div {...data} data-media="player" style={frame}>
						<iframe
							key={el.source.videoId}
							src={`https://www.youtube-nocookie.com/embed/${el.source.videoId}`}
							title={label}
							allow="fullscreen; picture-in-picture; encrypted-media"
							allowFullScreen
							referrerPolicy="strict-origin-when-cross-origin"
							style={fill}
						/>
					</div>
				);
			return (
				<div
					{...data}
					data-media="placeholder"
					// A styled box (icon + caption) standing in for the player, labelled as one image.
					// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
					role="img"
					aria-label={label}
					style={{
						...frame,
						display: base.display ?? "flex",
						flexDirection: "column",
						alignItems: "center",
						justifyContent: "center",
						gap: 16,
						color: "rgba(255, 255, 255, 0.85)",
					}}
				>
					<svg
						viewBox="0 0 64 64"
						aria-hidden
						style={{ width: "clamp(32px, 20%, 128px)", flexShrink: 0 }}
					>
						<circle
							cx="32"
							cy="32"
							r="30"
							fill="rgba(255, 255, 255, 0.12)"
							stroke="rgba(255, 255, 255, 0.6)"
							strokeWidth="2"
						/>
						<path d="M 26 20 L 46 32 L 26 44 Z" fill="#ffffff" />
					</svg>
					<span
						style={{
							maxWidth: "90%",
							overflow: "hidden",
							textOverflow: "ellipsis",
							whiteSpace: "nowrap",
							fontFamily: "Inter, system-ui, sans-serif",
							fontSize: 24,
							lineHeight: 1.25,
						}}
					>
						{label}
					</span>
				</div>
			);
		}
		case "code":
			return <CodeBlock element={el} step={shared.codeStep?.(el)} base={base} data={data} />;
		case "diagram":
			return <DiagramBlock element={el} slide={slide} resolver={resolver} base={base} data={data} />;
		case "table":
			return (
				<table
					{...data}
					style={{ ...base, borderCollapse: "collapse", tableLayout: "fixed" }}
				>
					<colgroup>
						{el.columnWidths.map((w, i) => (
							<col key={i} style={{ width: `${w * 100}%` }} />
						))}
					</colgroup>
					<tbody>
						{el.rows.map((row) => (
							<tr
								key={row.id}
								data-node-id={row.id}
								style={{
									background:
										row.fill.kind === "none"
											? undefined
											: fillToCss(row.fill, resolver),
								}}
							>
								{row.cells.map((cell) => {
									const Tag = cell.header ? "th" : "td";
									const cellStyle: CSSProperties = {
										...typographyToCss(cell.typography, resolver),
										padding: insetsToCss(cell.padding),
										background:
											cell.fill.kind === "none"
												? undefined
												: fillToCss(cell.fill, resolver),
										border: cell.border
											? `${cell.border.width}px ${cell.border.style} ${resolver.color(cell.border.color)}`
											: undefined,
										verticalAlign: "top",
									};
									return (
										<Tag key={cell.id} data-node-id={cell.id} style={cellStyle}>
											<RichTextView text={cell.text} resolver={resolver} />
										</Tag>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			);
	}
}

function RichTextView({ text, resolver }: { text: RichText; resolver: Resolver }): ReactNode {
	const items: ReactNode[] = [];
	let i = 0;
	while (i < text.paragraphs.length) {
		const p = text.paragraphs[i]!;
		if (p.list) {
			const List = p.list === "bullet" ? "ul" : "ol";
			const group = [];
			let j = i;
			while (j < text.paragraphs.length && text.paragraphs[j]!.list === p.list) {
				const q = text.paragraphs[j]!;
				group.push(
					<li key={q.id} data-node-id={q.id}>
						<Runs runs={q.runs} resolver={resolver} />
					</li>,
				);
				j++;
			}
			items.push(
				<List key={p.id} style={{ margin: 0, paddingLeft: "1.2em" }}>
					{group}
				</List>,
			);
			i = j;
		} else {
			const Tag = p.tag;
			items.push(
				<Tag
					key={p.id}
					data-node-id={p.id}
					style={{
						margin: 0,
						font: "inherit",
						fontSize: "inherit",
						fontWeight: "inherit",
					}}
				>
					<Runs runs={p.runs} resolver={resolver} />
				</Tag>,
			);
			i++;
		}
	}
	return <>{items}</>;
}

function Runs({
	runs,
	resolver,
}: {
	runs: RichText["paragraphs"][number]["runs"];
	resolver: Resolver;
}): ReactNode {
	return runs.map((run, idx) => {
		const style: CSSProperties = {};
		if (run.marks.bold) style.fontWeight = 700;
		if (run.marks.italic) style.fontStyle = "italic";
		const deco = [
			run.marks.underline ? "underline" : "",
			run.marks.strike ? "line-through" : "",
		]
			.filter(Boolean)
			.join(" ");
		if (deco) style.textDecoration = deco;
		if (run.marks.color) style.color = resolver.color(run.marks.color);
		if (run.marks.font) style.fontFamily = resolver.fontFamily(run.marks.font);
		if (run.marks.size) style.fontSize = run.marks.size;
		const lines = run.text.split("\n");
		const content = lines.flatMap((line, li) =>
			li === 0 ? [line] : [<br key={`br-${idx}-${li}`} />, line],
		);
		if (run.marks.link) {
			return (
				<a key={idx} href={run.marks.link} style={style} rel="noreferrer noopener">
					{content}
				</a>
			);
		}
		return Object.keys(style).length ? (
			<span key={idx} style={style}>
				{content}
			</span>
		) : (
			<span key={idx}>{content}</span>
		);
	});
}

type ConnectorRoute = Extract<Element, { type: "connector" }>["route"];

/** Route vertices from start to end, in the connector's local coordinates. */
function connectorPoints(
	x1: number,
	y1: number,
	x2: number,
	y2: number,
	route: ConnectorRoute,
): Point[] {
	switch (route) {
		case "straight":
			return [
				{ x: x1, y: y1 },
				{ x: x2, y: y2 },
			];
		case "hv":
			return [
				{ x: x1, y: y1 },
				{ x: x2, y: y1 },
				{ x: x2, y: y2 },
			];
		case "vh":
			return [
				{ x: x1, y: y1 },
				{ x: x1, y: y2 },
				{ x: x2, y: y2 },
			];
		case "elbow": {
			const mx = (x1 + x2) / 2;
			return [
				{ x: x1, y: y1 },
				{ x: mx, y: y1 },
				{ x: mx, y: y2 },
				{ x: x2, y: y2 },
			];
		}
	}
}

export function connectorPath(
	x1: number,
	y1: number,
	x2: number,
	y2: number,
	route: ConnectorRoute,
): string {
	return connectorPoints(x1, y1, x2, y2, route)
		.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
		.join(" ");
}

/**
 * Arrowhead triangle [tip, base1, base2] at `tip`, pointing away from `from`; the same
 * 6×6 stroke-width proportions as the marker used for clean connectors.
 */
function arrowHead(tip: Point, from: Point, strokeWidth: number): Point[] {
	const dx = tip.x - from.x;
	const dy = tip.y - from.y;
	const len = Math.hypot(dx, dy) || 1;
	const ux = dx / len;
	const uy = dy / len;
	const size = Math.max(6, strokeWidth * 6);
	const bx = tip.x - ux * size;
	const by = tip.y - uy * size;
	const half = size / 2;
	return [
		tip,
		{ x: bx - uy * half, y: by + ux * half },
		{ x: bx + uy * half, y: by - ux * half },
	];
}
