// Helpers to make Hono RPC a little bit easier.

import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import type { z } from "zod";

// A router whose handlers see the Worker's env.
export function router() {
	return new Hono<{ Bindings: Env }>();
}

const ALLOWED_ORIGINS = new Set([
	"https://live.incord.ai",
	"https://watchman.incord.ai",
	"https://incord.ai",
	"tauri://localhost",
	"http://tauri.localhost",
	"https://tauri.localhost",
]);

function resolveAllowedOrigin(origin: string | undefined, appUrl: string): string | null {
	if (!origin) return appUrl;
	if (origin === appUrl || ALLOWED_ORIGINS.has(origin)) return origin;
	if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return origin;
	return null;
}

// Allows requests from Watchman Live web, Watchman Desktop (Tauri), and Watchman Phone.
export const withCors = createMiddleware<{
	Bindings: Env;
}>(async (c, next) => {
	const corsMiddleware = cors({
		origin: (origin) => resolveAllowedOrigin(origin, c.env.APP_URL),
		allowMethods: ["GET", "POST", "OPTIONS"],
		// Tabs signed in on a build with accounts still send Authorization; the join route ignores it.
		allowHeaders: ["Content-Type", "Authorization", "X-Host-Token"],
	});

	return corsMiddleware(c, next);
});

// Validates the JSON body against `schema`.
export function withJson<T extends z.ZodType>(schema: T) {
	return zValidator("json", schema);
}

// Validates the path parameters against `schema`.
export function withParam<T extends z.ZodType>(schema: T) {
	return zValidator("param", schema);
}
