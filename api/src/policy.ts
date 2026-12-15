/**
 * In-memory room security & audio moderation store for Watchman Live.
 *
 * Enforces:
 *  - Public vs Password-Protected Private rooms (salted SHA-256 verification)
 *  - Audio moderation modes: `open`, `mute_on_join`, `hard_mute` (admin-only unmute)
 *  - Guest "Request to Speak" queue + Host/Admin approve/revoke/mute-all actions
 */

export type RoomAudioMode = "open" | "mute_on_join" | "hard_mute";

export interface SpeakRequest {
	identity: string;
	name: string;
	requestedAt: number;
}

export interface RoomPolicySnapshot {
	passwordProtected: boolean;
	audioMode: RoomAudioMode;
	canUnmute: boolean;
	speakRequested: boolean;
	hostPresent: boolean;
	updatedAt: number;
	speakRequests?: SpeakRequest[];
	allowedSpeakers?: string[];
}

interface RoomPolicyRecord {
	room: string;
	hostToken: string;
	passwordHash: string | null;
	audioMode: RoomAudioMode;
	allowedSpeakers: Set<string>;
	speakRequests: Map<string, SpeakRequest>;
	updatedAt: number;
}

const ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const rooms = new Map<string, RoomPolicyRecord>();

function pruneStaleRooms(now = Date.now()): void {
	if (rooms.size < 64) return;
	for (const [key, rec] of rooms) {
		if (now - rec.updatedAt > ROOM_TTL_MS) rooms.delete(key);
	}
}

async function hashPassword(room: string, password: string): Promise<string> {
	const data = new TextEncoder().encode(`watchman-live:${room}:${password}`);
	const digest = await crypto.subtle.digest("SHA-256", data);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

export function getRoomPolicyRecord(room: string): RoomPolicyRecord | undefined {
	const rec = rooms.get(room);
	if (!rec) return undefined;
	if (Date.now() - rec.updatedAt > ROOM_TTL_MS) {
		rooms.delete(room);
		return undefined;
	}
	return rec;
}

export function isValidHostToken(room: string, hostToken?: string | null): boolean {
	if (!hostToken) return false;
	const rec = getRoomPolicyRecord(room);
	if (!rec) return false;
	return timingSafeEqual(rec.hostToken, hostToken);
}

/** Verifies whether a join request is authorized for a password-protected room. */
export async function verifyRoomJoinAccess(
	room: string,
	opts: { password?: string; hostToken?: string },
): Promise<{ ok: true; isHost: boolean } | { ok: false; code: "password_required" | "invalid_password" }> {
	const rec = getRoomPolicyRecord(room);
	if (!rec) return { ok: true, isHost: false };
	if (opts.hostToken && timingSafeEqual(rec.hostToken, opts.hostToken)) {
		return { ok: true, isHost: true };
	}
	if (!rec.passwordHash) {
		return { ok: true, isHost: false };
	}
	const provided = opts.password?.trim() ?? "";
	if (!provided) {
		return { ok: false, code: "password_required" };
	}
	const providedHash = await hashPassword(room, provided);
	if (!timingSafeEqual(rec.passwordHash, providedHash)) {
		return { ok: false, code: "invalid_password" };
	}
	return { ok: true, isHost: false };
}

/** Host/Admin creates or updates room password and audio moderation mode. */
export async function upsertRoomPolicy(
	room: string,
	params: {
		hostToken: string;
		password?: string | null;
		clearPassword?: boolean;
		audioMode?: RoomAudioMode;
	},
): Promise<{ ok: true; snapshot: RoomPolicySnapshot } | { ok: false; error: string }> {
	pruneStaleRooms();
	const token = params.hostToken.trim();
	if (token.length < 16) {
		return { ok: false, error: "Invalid host token" };
	}

	let rec = getRoomPolicyRecord(room);
	if (rec && !timingSafeEqual(rec.hostToken, token)) {
		return { ok: false, error: "Only the meeting host can change room security settings" };
	}
	if (!rec) {
		rec = {
			room,
			hostToken: token,
			passwordHash: null,
			audioMode: "open",
			allowedSpeakers: new Set(),
			speakRequests: new Map(),
			updatedAt: Date.now(),
		};
		rooms.set(room, rec);
	}

	if (params.clearPassword || params.password === null || params.password === "") {
		rec.passwordHash = null;
	} else if (typeof params.password === "string" && params.password.trim().length > 0) {
		rec.passwordHash = await hashPassword(room, params.password.trim());
	}

	if (params.audioMode) {
		rec.audioMode = params.audioMode;
		if (params.audioMode !== "hard_mute") {
			rec.speakRequests.clear();
		}
	}
	rec.updatedAt = Date.now();

	return {
		ok: true,
		snapshot: buildRoomPolicySnapshot(room, { hostToken: token }),
	};
}

/** Guest submits or cancels a "Request to Speak" (raise hand). */
export function setGuestSpeakRequest(
	room: string,
	identity: string,
	name: string,
	cancel = false,
): RoomPolicySnapshot {
	const rec = getRoomPolicyRecord(room);
	if (rec) {
		if (cancel) {
			rec.speakRequests.delete(identity);
		} else if (!rec.allowedSpeakers.has(identity)) {
			rec.speakRequests.set(identity, {
				identity,
				name: name.trim().slice(0, 48) || "Guest",
				requestedAt: Date.now(),
			});
		}
		rec.updatedAt = Date.now();
	}
	return buildRoomPolicySnapshot(room, { identity });
}

/** Host/Admin approves or revokes a guest's speaking permission (or mutes all guests). */
export function applyHostSpeakDecision(
	room: string,
	params: {
		hostToken: string;
		identity?: string;
		allow?: boolean;
		dismiss?: boolean;
		muteAll?: boolean;
	},
): { ok: true; snapshot: RoomPolicySnapshot } | { ok: false; error: string } {
	const rec = getRoomPolicyRecord(room);
	if (!rec || !timingSafeEqual(rec.hostToken, params.hostToken.trim())) {
		return { ok: false, error: "Host authorization required" };
	}
	if (params.muteAll) {
		rec.allowedSpeakers.clear();
		rec.speakRequests.clear();
	} else if (params.identity) {
		const id = params.identity.trim();
		if (params.dismiss) {
			rec.speakRequests.delete(id);
		} else if (params.allow) {
			rec.allowedSpeakers.add(id);
			rec.speakRequests.delete(id);
		} else {
			rec.allowedSpeakers.delete(id);
			rec.speakRequests.delete(id);
		}
	}
	rec.updatedAt = Date.now();
	return { ok: true, snapshot: buildRoomPolicySnapshot(room, { hostToken: rec.hostToken }) };
}

/** Builds a safe policy snapshot for either a guest or the authenticated Host. */
export function buildRoomPolicySnapshot(
	room: string,
	opts: { identity?: string; hostToken?: string } = {},
): RoomPolicySnapshot {
	const rec = getRoomPolicyRecord(room);
	if (!rec) {
		return {
			passwordProtected: false,
			audioMode: "open",
			canUnmute: true,
			speakRequested: false,
			hostPresent: false,
			updatedAt: Date.now(),
		};
	}
	const isHost = Boolean(opts.hostToken && timingSafeEqual(rec.hostToken, opts.hostToken));
	const id = opts.identity?.trim() ?? "";
	const canUnmute =
		isHost || rec.audioMode !== "hard_mute" || (Boolean(id) && rec.allowedSpeakers.has(id));
	const speakRequested = Boolean(id && rec.speakRequests.has(id));

	const base: RoomPolicySnapshot = {
		passwordProtected: rec.passwordHash !== null,
		audioMode: rec.audioMode,
		canUnmute,
		speakRequested,
		hostPresent: true,
		updatedAt: rec.updatedAt,
	};
	if (isHost) {
		base.speakRequests = Array.from(rec.speakRequests.values()).sort((a, b) => a.requestedAt - b.requestedAt);
		base.allowedSpeakers = Array.from(rec.allowedSpeakers);
	}
	return base;
}
