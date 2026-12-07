import { type Element, defaultStyle, fixtureId, twoSlideDeck } from "@slides/deck-model";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SlideView } from "./Slide";

const SLIDE = fixtureId(10);

function render(iconName: string) {
	const doc = twoSlideDeck();
	const id = fixtureId(600);
	const icon: Element = {
		id,
		type: "icon",
		name: "",
		placement: { kind: "absolute", frame: { x: 0, y: 0, width: 96, height: 96, rotation: 0 } },
		style: defaultStyle,
		locked: false,
		visible: true,
		builds: [],
		clips: [],
		iconName,
		strokeWidth: 2,
	};
	doc.slides[SLIDE]!.elements[id] = icon;
	doc.slides[SLIDE]!.rootIds.push(id);
	return renderToStaticMarkup(
		createElement(SlideView, { doc, slideId: SLIDE, assetUrl: () => null }),
	);
}

it("draws a listed icon as an inline SVG", () => {
	const html = render("rocket");
	expect(html).toMatch(/data-icon="rocket"[^>]*><svg[^>]*lucide-rocket/);
});

it("keeps an unknown icon name as an empty box", () => {
	expect(render("not-an-icon")).toMatch(/data-icon="not-an-icon"[^>]*><\/div>/);
});
