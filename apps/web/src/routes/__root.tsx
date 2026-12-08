import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/ibm-plex-sans";
import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "@fontsource/ibm-plex-mono/700.css";
import { SlideStyles } from "@slides/slide-renderer";
import type { QueryClient } from "@tanstack/react-query";
import {
	ErrorComponent,
	HeadContent,
	Outlet,
	Scripts,
	createRootRouteWithContext,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import themeCss from "~/styles/theme.css?url";

interface RouterContext {
	queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ name: "color-scheme", content: "light dark" },
			{ title: "Slides — Local HTML Presentations" },
		],
		links: [
			{ rel: "stylesheet", href: themeCss },
			{ rel: "stylesheet", href: "/api/fonts/stylesheet.css" },
		],
	}),
	component: RootComponent,
	notFoundComponent: () => (
		<main className="flex min-h-dvh items-center justify-center text-muted-foreground">
			Not found
		</main>
	),
	errorComponent: (props) => <ErrorComponent {...props} />,
});

function RootComponent() {
	return (
		<RootDocument>
			<Outlet />
		</RootDocument>
	);
}

function RootDocument({ children }: { children: ReactNode }) {
	return (
		<html lang="en" data-theme="light" suppressHydrationWarning>
			<head>
				<HeadContent />
				{/* Sizes every .slider-slide to 1920×1080; without it slides collapse to their padding box. */}
				<SlideStyles />
			</head>
			<body className="min-h-dvh bg-background font-sans text-foreground antialiased">
				{children}
				<Scripts />
			</body>
		</html>
	);
}
