import { createServerFn } from "@tanstack/react-start";
import { viewStateInputSchema } from "~/lib/schemas";

export const heartbeatView = createServerFn({ method: "POST" })
	.validator(viewStateInputSchema)
	.handler(async ({ data }) => {
		const { getSlidesRuntime } = await import("../runtime");
		const { writeViewHeartbeat } = await import("@slides/deck-store");
		const { workspaceRoot } = getSlidesRuntime();
		const { surfaceId, ...view } = data;
		const hb = await writeViewHeartbeat(workspaceRoot, surfaceId, view);
		return { ok: true as const, updatedAt: hb.updatedAt };
	});
