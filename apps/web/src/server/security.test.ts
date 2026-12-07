import { describe, expect, it } from "vitest";
import { localSecurityRejection } from "./security";

describe("localSecurityRejection (§11.5, §16.11)", () => {
	it("allows loopback hosts and devcontainer/Codespaces forwarding hosts", () => {
		for (const host of [
			"127.0.0.1:4321",
			"localhost:4321",
			"[::1]:4321",
			"my-space-4321.app.github.dev",
			"my-space-4321.preview.app.github.dev",
		]) {
			const req = new Request(`http://${host}/api/decks/demo/events`, {
				headers: { host, origin: `http://${host}` },
			});
			expect(localSecurityRejection(req, {})).toBeNull();
		}
	});

	it("rejects DNS-rebinding hosts with 403 on every route including /mcp and assets", () => {
		for (const path of ["/api/decks/demo/events", "/api/decks/demo/assets/a.png", "/mcp"]) {
			const req = new Request(`http://evil.example.com:4321${path}`, {
				headers: { host: "evil.example.com:4321" },
			});
			const res = localSecurityRejection(req, {});
			expect(res?.status).toBe(403);
		}
	});

	it("rejects cross-origin requests from untrusted origins with 403", () => {
		const req = new Request("http://127.0.0.1:4321/mcp", {
			method: "POST",
			headers: {
				host: "127.0.0.1:4321",
				origin: "https://attacker.example",
			},
		});
		expect(localSecurityRejection(req, {})?.status).toBe(403);

		const nullOrigin = new Request("http://127.0.0.1:4321/api/decks/demo/events", {
			headers: { host: "127.0.0.1:4321", origin: "null" },
		});
		expect(localSecurityRejection(nullOrigin, {})?.status).toBe(403);
	});

	it("supports custom SLIDES_ALLOWED_HOSTS patterns", () => {
		const req = new Request("http://slides.internal.lan:4321/", {
			headers: {
				host: "slides.internal.lan:4321",
				origin: "http://slides.internal.lan:4321",
			},
		});
		expect(localSecurityRejection(req, {})?.status).toBe(403);
		expect(
			localSecurityRejection(req, { SLIDES_ALLOWED_HOSTS: "*.internal.lan" }),
		).toBeNull();
	});
});
