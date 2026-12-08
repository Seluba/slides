import { describe, expect, it } from "vitest";
import { sanitizeSvg } from "./svg";

describe("sanitizeSvg (pure-JS AST validator)", () => {
	it("accepts clean vector SVG and returns viewBox", () => {
		const res = sanitizeSvg(
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect x="10" y="10" width="180" height="80" rx="8" fill="#14213d"/></svg>`,
		);
		expect(res.viewBox).toEqual([0, 0, 200, 100]);
		expect(res.svg).toContain("<svg");
		expect(res.nodes).toBeGreaterThanOrEqual(2);
	});

	it("rejects forbidden elements, event handlers, style attrs, and external URLs", () => {
		expect(() =>
			sanitizeSvg(`<svg viewBox="0 0 10 10"><script>alert(1)</script></svg>`),
		).toThrow(/not allowed/);
		expect(() =>
			sanitizeSvg(`<svg viewBox="0 0 10 10"><text x="1" y="1">hi</text></svg>`),
		).toThrow(/not allowed/);
		expect(() =>
			sanitizeSvg(`<svg viewBox="0 0 10 10"><rect onclick="alert(1)" width="5" height="5"/></svg>`),
		).toThrow(/not allowed/);
		expect(() =>
			sanitizeSvg(`<svg viewBox="0 0 10 10"><rect style="fill:red" width="5" height="5"/></svg>`),
		).toThrow(/not allowed/);
		expect(() =>
			sanitizeSvg(`<svg viewBox="0 0 10 10"><rect fill="url(https://evil.test/x)" width="5" height="5"/></svg>`),
		).toThrow(/external URLs/);
		expect(() =>
			sanitizeSvg(`<svg viewBox="0 0 10 10"><div/></svg>`),
		).toThrow(/disallowed element/);
	});
});
