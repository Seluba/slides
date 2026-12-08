import { type DeckDocument, findFont } from "@slides/deck-model";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import {
	color,
	graphic,
	init,
	setPlatformAPI,
	type DefaultLabelFormatterCallbackParams,
	type EChartsOption,
	type SeriesOption,
} from "echarts";
import { z } from "zod";
import { StoreError } from "./errors";
import { bundledFonts, type CustomFontEntry } from "./fonts";

const label = z.string().min(1).max(80);
const value = z.number().min(-1e12).max(1e12);
const hex = z.string().regex(/^#[\da-f]{6}$/i);
const common = {
	width: z.number().int().min(640).max(1920).default(1200),
	height: z.number().int().min(360).max(1080).default(640),
	fontSize: z.number().int().min(24).max(48).default(24),
	fontId: z.string().max(64).optional(),
	background: z.union([hex, z.literal("transparent")]).optional(),
	foreground: hex.optional(),
	colors: z.array(hex).min(1).max(8).optional(),
	legend: z.boolean().default(true),
	showValues: z.boolean().default(false),
};
const cartesian = {
	...common,
	xLabel: z.string().max(80).optional(),
	yLabel: z.string().max(80).optional(),
};
const categories = {
	...cartesian,
	labels: z.array(label).min(1).max(30),
	series: z
		.array(
			z.strictObject({
				name: label,
				values: z.array(value.nullable()).min(1).max(30),
			}),
		)
		.min(1)
		.max(8),
};
const circular = {
	...common,
	slices: z
		.array(z.strictObject({ name: label, value: value.nonnegative() }))
		.min(1)
		.max(12),
};

export const chartSpec = z
	.discriminatedUnion("type", [
		z.strictObject({
			type: z.literal("bar"),
			...categories,
			horizontal: z.boolean().default(false),
		}),
		z.strictObject({ type: z.literal("line"), ...categories }),
		z.strictObject({ type: z.literal("area"), ...categories }),
		z.strictObject({
			type: z.literal("scatter"),
			...cartesian,
			series: z
				.array(
					z.strictObject({
						name: label,
						points: z
							.array(z.tuple([value, value]))
							.min(1)
							.max(500),
					}),
				)
				.min(1)
				.max(8),
		}),
		z.strictObject({ type: z.literal("pie"), ...circular }),
		z.strictObject({ type: z.literal("doughnut"), ...circular }),
	])
	.superRefine((spec, ctx) => {
		if (spec.type === "pie" || spec.type === "doughnut") {
			if (!spec.slices.some((slice) => slice.value > 0))
				ctx.addIssue({
					code: "custom",
					path: ["slices"],
					message: "A pie needs a positive total",
				});
		} else if (spec.type !== "scatter") {
			spec.series.forEach((series, i) => {
				if (series.values.length !== spec.labels.length)
					ctx.addIssue({
						code: "custom",
						path: ["series", i, "values"],
						message:
							"Each series needs one value per label; use null for missing values",
					});
			});
		}
	});

type ChartSpec = z.infer<typeof chartSpec>;
const numberFormat = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 21 });
const measuring = createCanvas(1, 1).getContext("2d");
setPlatformAPI({
	measureText: (text, font) => {
		if (font) measuring.font = font;
		return measuring.measureText(text);
	},
});
const registeredFonts = new Set<string>();

function chartFont(
	doc: Pick<DeckDocument, "theme" | "faces">,
	fontId?: string,
	customFonts: readonly CustomFontEntry[] = [],
): string {
	const family = findFont(doc, fontId ?? doc.theme.fonts.body ?? "inter")?.family;
	const allFonts = [...bundledFonts(), ...customFonts];
	const fonts = allFonts.filter((font) => font.family === family);
	if (!family || fonts.length === 0)
		throw new StoreError("VALIDATION", "Choose a bundled or custom fontId available in this deck");
	const cacheKey = `${family}::${fonts.length}`;
	if (!registeredFonts.has(cacheKey)) {
		for (const font of fonts) {
			const bytes = Buffer.from(font.readBytesSync());
			if (!GlobalFonts.register(bytes, family))
				throw new StoreError("UNAVAILABLE", "Chart font could not be loaded");
		}
		registeredFonts.add(cacheKey);
	}
	return family;
}

function chartOptions(
	spec: ChartSpec,
	doc: Pick<DeckDocument, "theme" | "faces">,
	customFonts: readonly CustomFontEntry[] = [],
): EChartsOption {
	const fontFamily = chartFont(doc, spec.fontId, customFonts);
	const foreground = spec.foreground ?? doc.theme.colors.foreground;
	const textStyle = { color: foreground, fontFamily, fontSize: spec.fontSize };
	const option: EChartsOption = {
		animation: false,
		backgroundColor: spec.background ?? doc.theme.colors.background,
		color: spec.colors ?? [
			doc.theme.colors.accent,
			doc.theme.colors.muted,
			doc.theme.colors.foreground,
			color.lift(doc.theme.colors.accent, -0.25),
			color.lift(doc.theme.colors.accent, 0.25),
			color.lift(doc.theme.colors.muted, -0.25),
			color.lift(doc.theme.colors.muted, 0.25),
			color.lift(doc.theme.colors.foreground, -0.25),
		],
		textStyle,
		legend: {
			show: spec.legend,
			top: 16,
			textStyle,
			itemWidth: 24,
			itemHeight: 14,
			itemGap: 28,
		},
	};
	if (spec.type === "pie" || spec.type === "doughnut") {
		option.series = [
			{
				type: "pie",
				radius: spec.type === "doughnut" ? ["42%", "66%"] : "66%",
				center: ["50%", "55%"],
				data: spec.slices,
				label: {
					...textStyle,
					formatter: (params) =>
						spec.showValues
							? `${params.name}: ${numberFormat.format(Number(params.value))}`
							: params.name,
				},
				labelLine: { lineStyle: { color: foreground } },
			},
		];
		return option;
	}

	const horizontal = spec.type === "bar" && spec.horizontal;
	const axisStyle = {
		nameLocation: "middle" as const,
		nameGap: 54,
		nameTextStyle: textStyle,
		axisLabel: { ...textStyle, margin: 16 },
		axisLine: { lineStyle: { color: doc.theme.colors.border } },
		axisTick: { show: false },
	};
	const numericAxis = {
		...axisStyle,
		type: "value" as const,
		scale: spec.type === "scatter" || spec.type === "line",
		splitLine: { lineStyle: { color: doc.theme.colors.border, type: "dashed" as const } },
	};
	const grid = {
		left: spec.yLabel ? 100 : 40,
		right: 48,
		top: spec.legend ? 88 : 40,
		bottom: spec.xLabel ? 100 : 48,
		outerBoundsMode: "auto" as const,
		outerBoundsContain: "axisLabel" as const,
	};
	option.grid = grid;
	if (spec.type === "scatter") {
		option.xAxis = { ...numericAxis, name: spec.xLabel };
		option.yAxis = { ...numericAxis, name: spec.yLabel };
		option.series = spec.series.map((series) => ({
			type: "scatter",
			name: series.name,
			data: series.points,
			symbolSize: 14,
			label: {
				...textStyle,
				show: spec.showValues,
				position: "top",
				formatter: (params) => {
					const point = series.points[params.dataIndex]!;
					return `${numberFormat.format(point[0])}, ${numberFormat.format(point[1])}`;
				},
			},
		}));
		return option;
	}
	const rotate =
		!horizontal && (spec.labels.length > 8 || spec.labels.some((s) => s.length > 12)) ? 35 : 0;
	const angle = (rotate * Math.PI) / 180;
	const labelRects = spec.labels.map((text) =>
		new graphic.Text({
			style: { text, fontFamily, fontSize: spec.fontSize },
		}).getBoundingRect(),
	);
	const labelWidth = Math.max(
		...labelRects.map((rect) => rect.width * Math.cos(angle) + rect.height * Math.sin(angle)),
	);
	const labelHeight = Math.max(
		...labelRects.map((rect) => rect.width * Math.sin(angle) + rect.height * Math.cos(angle)),
	);
	if (horizontal || rotate) {
		grid.left += labelWidth + axisStyle.axisLabel.margin;
	} else {
		grid.left = Math.max(grid.left, labelWidth / 2 + axisStyle.axisLabel.margin);
		grid.right = Math.max(grid.right, labelWidth / 2 + axisStyle.axisLabel.margin);
	}
	grid.bottom += (horizontal ? spec.fontSize : labelHeight) + axisStyle.axisLabel.margin;
	const plotWidth = spec.width - grid.left - grid.right;
	const plotHeight = spec.height - grid.top - grid.bottom;
	if (plotWidth < 160 || plotHeight < 120)
		throw new StoreError(
			"VALIDATION",
			"Category labels leave too little plotting space; increase chart width/height, reduce fontSize, shorten labels, or use horizontal bars",
		);
	const categoryAxis = {
		...axisStyle,
		type: "category" as const,
		data: spec.labels,
		axisLabel: {
			...axisStyle.axisLabel,
			interval: 0,
			rotate,
		},
	};
	option.xAxis = { ...(horizontal ? numericAxis : categoryAxis), name: spec.xLabel };
	option.yAxis = { ...(horizontal ? categoryAxis : numericAxis), name: spec.yLabel };
	option.series = spec.series.map((series): SeriesOption => ({
		type: spec.type === "bar" ? "bar" : "line",
		name: series.name,
		data: series.values,
		...(spec.type === "area" ? { areaStyle: { opacity: 0.18 } } : {}),
		...(spec.type === "bar"
			? { barMaxWidth: 100 }
			: { lineStyle: { width: 4 }, symbolSize: 10, connectNulls: false }),
		label: {
			...textStyle,
			show: spec.showValues,
			position: horizontal ? "right" : "top",
			formatter: (params: DefaultLabelFormatterCallbackParams) =>
				numberFormat.format(Number(params.value)),
		},
	}));
	return option;
}

export async function renderChartPng(
	input: unknown,
	doc: Pick<DeckDocument, "theme" | "faces">,
	opts: { customFonts?: readonly CustomFontEntry[] } = {},
) {
	const parsed = chartSpec.safeParse(input);
	if (!parsed.success)
		throw new StoreError("VALIDATION", "Invalid chart data", { issues: parsed.error.issues });
	const spec = parsed.data;
	const options = chartOptions(spec, doc, opts.customFonts);
	const canvas = createCanvas(spec.width, spec.height);
	const chart = init(canvas as unknown as HTMLElement, null, {
		renderer: "canvas",
		ssr: true,
		width: spec.width,
		height: spec.height,
		devicePixelRatio: 2,
	});
	try {
		chart.setOption(options);
		chart.getZr().flush();
		const png = await canvas.encode("png");
		const notes =
			"labels" in spec && spec.labels.length > 12
				? [
						"Dense category labels: prefer a horizontal bar chart or fewer categories for slide readability",
					]
				: [];
		return {
			png,
			width: spec.width,
			height: spec.height,
			pixelWidth: canvas.width,
			pixelHeight: canvas.height,
			notes,
		};
	} finally {
		chart.dispose();
	}
}
