// The `type` keyword is VERY important here
import type * as Api from "@hang/api";
import { secret } from "@hang/api/client";
import { hc } from "hono/client";

// The API's route and response types.
export type * from "@hang/api";
// The API's browser-safe schemas and helpers.
export * from "@hang/api/client";

export type RoomAudioMode = "open" | "mute_on_join" | "hard_mute";

export interface RoomPolicySnapshot {
	passwordProtected: boolean;
	audioMode: RoomAudioMode;
	canUnmute: boolean;
	speakRequested: boolean;
	hostPresent: boolean;
	updatedAt: number;
}

export class JoinPasswordError extends Error {
	readonly code: "password_required" | "invalid_password";
	constructor(code: "password_required" | "invalid_password") {
		super(code === "invalid_password" ? "Incorrect room password" : "This meeting requires a password");
		this.name = "JoinPasswordError";
		this.code = code;
	}
}

const API_BASE = String(import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

// The API's routes, as a typed RPC client.
export const routes = hc<Api.App>(API_BASE);

// This tab's guest secret, held only in memory so a reload, duplicate, or opened tab never shares its identity.
const tab = secret();

// Ask for a grant to `room` as this tab's guest identity, the same one on every renewal.
export async function join(room: string, signal: AbortSignal, password?: string) {
	const response = await fetch(`${API_BASE}/room/${encodeURIComponent(room)}/join`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ secret: tab, ...(password ? { password } : {}) }),
		signal,
	});
	if (response.status === 403) {
		const data = (await response.json().catch(() => ({}))) as { error?: string };
		if (data.error === "password_required" || data.error === "invalid_password") {
			throw new JoinPasswordError(data.error);
		}
	}
	if (!response.ok) throw new Error(response.statusText || `HTTP ${response.status}`);
	return (await response.json()) as {
		path: string;
		relay: string;
		token: string;
		lifetime?: number;
		policy?: RoomPolicySnapshot;
	};
}

export async function fetchRoomPolicy(
	room: string,
	identity?: string,
	signal?: AbortSignal,
): Promise<RoomPolicySnapshot | null> {
	const qs = identity ? `?identity=${encodeURIComponent(identity)}` : "";
	const res = await fetch(`${API_BASE}/room/${encodeURIComponent(room)}/policy${qs}`, { signal });
	if (!res.ok) return null;
	return (await res.json()) as RoomPolicySnapshot;
}

export async function requestToSpeak(
	room: string,
	name: string,
	cancel = false,
): Promise<RoomPolicySnapshot | null> {
	const res = await fetch(`${API_BASE}/room/${encodeURIComponent(room)}/speak-request`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ secret: tab, name: name.trim() || "Guest", cancel }),
	});
	if (!res.ok) return null;
	return (await res.json()) as RoomPolicySnapshot;
}
