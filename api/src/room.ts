import * as MoqAuth from "@moq/auth";
import { wall } from "@moq/clock";
import { z } from "zod";
import { base64url, isValidRoom, ROOM_NAME_ERROR, secretSchema } from "./client";
import {
	applyHostSpeakDecision,
	buildRoomPolicySnapshot,
	setGuestSpeakRequest,
	upsertRoomPolicy,
	verifyRoomJoinAccess,
} from "./policy";
import * as rpc from "./rpc";

// Parses a room name by the same rule the create form applies.
const nameSchema = z.string().refine(isValidRoom, ROOM_NAME_ERROR);
// A room name that passed `nameSchema`.
type Name = z.infer<typeof nameSchema>;

// Seconds a room token admits its holder; the app renews it before then.
// Long, because a session on moq-lite before 07 can only take a renewed token by redialing.
export const LIFETIME = 2 * 60 * 60;

// Seconds an external tool's tokens admit it. Longer than LIFETIME, since OBS and the CLI cannot renew and the
// relay ends a session once its token expires, yet short enough that a leaked token soon stops working.
export const EXTERNAL_LIFETIME = 4 * 60 * 60;

// A relay URL and the token that admits its holder there for `lifetime` seconds.
export interface Grant {
	relay: URL;
	token: string;
	lifetime: number;
}

// Tokens for a tool outside the browser: `publish` streams in beneath the fresh identity `path`, `subscribe` only watches.
export interface External {
	relay: URL;
	path: string;
	publish: string;
	subscribe: string;
	lifetime: number;
}

type Relay = Record<"RELAY_SECRET" | "RELAY_PREFIX" | "RELAY_URL", string>;

// The guest identity a tab's secret holds in `room`: stable for that tab, unlinkable across rooms, and unguessable
// from the path, which the whole room sees.
export async function guest(secret: string, room: Name): Promise<string> {
	// The secret's fixed length keeps the concatenation unambiguous.
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret + room));
	return `guest/${base64url(new Uint8Array(digest))}`;
}

// Signs relay tokens scoped to rooms with the relay's secret key.
export class Context {
	#key: MoqAuth.Key;
	#env: Relay;

	constructor(env: Relay) {
		this.#key = MoqAuth.Key.parse(env.RELAY_SECRET);
		this.#env = env;
	}

	// Grants watching the whole room and publishing only beneath `identity`.
	async sign(room: Name, identity: string): Promise<Grant> {
		// Each grant is a prefix covering its path and everything beneath; "" is the whole room.
		return await this.#grant(this.#room(room), { subscribe: [""], publish: [identity] }, LIFETIME);
	}

	// Mints an identity no participant holds, so the publish token can never stream as anyone else.
	// Uncapped like a participant's: the released relay refuses a grant with a `rate`.
	async signExternal(room: Name): Promise<External> {
		const path = `external/${crypto.randomUUID()}`;
		const root = this.#room(room);
		const publish = await this.#grant(root, { publish: [path] }, EXTERNAL_LIFETIME);
		const subscribe = await this.#grant(root, { subscribe: [""] }, EXTERNAL_LIFETIME);
		return {
			relay: publish.relay,
			path,
			publish: publish.token,
			subscribe: subscribe.token,
			lifetime: EXTERNAL_LIFETIME,
		};
	}

	#room(room: Name): string {
		return `${this.#env.RELAY_PREFIX}/${room}`;
	}

	async #grant(
		root: string,
		grants: Pick<MoqAuth.Claims, "publish" | "subscribe">,
		lifetime: number,
	): Promise<Grant> {
		const expires = Math.floor(wall().asUnixMillis() / 1000) + lifetime;
		const token = await MoqAuth.Key.sign(this.#key, { root, ...grants, expires });
		// The token rides apart from the URL, so the app can replace it without redialing.
		return { relay: new URL(root, this.#env.RELAY_URL), token, lifetime };
	}
}

// Routes under /room to join a room, manage security/moderation policy, or connect an external tool such as OBS.
const audioModeSchema = z.enum(["open", "mute_on_join", "hard_mute"]);

export const router = rpc
	.router()
	.post(
		"/:room/join",
		rpc.withParam(z.object({ room: nameSchema })),
		// Unknown fields, such as the `guest` credential older builds send, are ignored.
		rpc.withJson(
			z.object({
				secret: secretSchema.optional(),
				password: z.string().max(128).optional(),
				hostToken: z.string().max(128).optional(),
			}),
		),
		async (c) => {
			const room = c.req.valid("param").room;
			const { secret, password, hostToken } = c.req.valid("json");
			const access = await verifyRoomJoinAccess(room, { password, hostToken });
			if (!access.ok) {
				const policy = buildRoomPolicySnapshot(room);
				return c.json(
					{
						error: access.code,
						passwordProtected: policy.passwordProtected,
						audioMode: policy.audioMode,
					},
					403,
				);
			}
			// Without a secret the identity is fresh, so it widens no one's grant.
			const path = secret ? await guest(secret, room) : `guest/${crypto.randomUUID()}`;
			const grant = await new Context(c.env).sign(room, path);
			const policy = buildRoomPolicySnapshot(room, {
				identity: path,
				hostToken: access.isHost ? hostToken : undefined,
			});
			return c.json({ ...grant, path, policy });
		},
	)
	// Query current room security & audio moderation policy (Host passes X-Host-Token for speak requests queue).
	.get("/:room/policy", rpc.withParam(z.object({ room: nameSchema })), async (c) => {
		const room = c.req.valid("param").room;
		const identity = c.req.query("identity") ?? undefined;
		const hostToken = c.req.header("x-host-token") ?? undefined;
		return c.json(buildRoomPolicySnapshot(room, { identity, hostToken }));
	})
	// Host/Admin updates room password (public vs private) and guest audio moderation mode.
	.post(
		"/:room/policy",
		rpc.withParam(z.object({ room: nameSchema })),
		rpc.withJson(
			z.object({
				hostToken: z.string().min(16).max(128),
				password: z.string().max(128).nullable().optional(),
				clearPassword: z.boolean().optional(),
				audioMode: audioModeSchema.optional(),
			}),
		),
		async (c) => {
			const room = c.req.valid("param").room;
			const body = c.req.valid("json");
			const res = await upsertRoomPolicy(room, body);
			if (!res.ok) return c.json({ error: res.error }, 403);
			return c.json(res.snapshot);
		},
	)
	// Guest submits or cancels a "Request to Speak" (raise hand) in hard_mute rooms.
	.post(
		"/:room/speak-request",
		rpc.withParam(z.object({ room: nameSchema })),
		rpc.withJson(
			z.object({
				secret: secretSchema,
				name: z.string().max(48).optional(),
				cancel: z.boolean().optional(),
			}),
		),
		async (c) => {
			const room = c.req.valid("param").room;
			const { secret, name, cancel } = c.req.valid("json");
			const identity = await guest(secret, room);
			return c.json(setGuestSpeakRequest(room, identity, name ?? "Guest", Boolean(cancel)));
		},
	)
	// Host/Admin approves or revokes speaking permission for a guest (or mutes all).
	.post(
		"/:room/speak-decision",
		rpc.withParam(z.object({ room: nameSchema })),
		rpc.withJson(
			z.object({
				hostToken: z.string().min(16).max(128),
				identity: z.string().max(128).optional(),
				allow: z.boolean().optional(),
				dismiss: z.boolean().optional(),
				muteAll: z.boolean().optional(),
			}),
		),
		async (c) => {
			const room = c.req.valid("param").room;
			const body = c.req.valid("json");
			const res = applyHostSpeakDecision(room, body);
			if (!res.ok) return c.json({ error: res.error }, 403);
			return c.json(res.snapshot);
		},
	)
	// Open to anyone, as joining as a fresh guest is: the identity is new, so it widens no one's grant.
	.post("/:room/external", rpc.withParam(z.object({ room: nameSchema })), async (c) => {
		return c.json(await new Context(c.env).signExternal(c.req.valid("param").room));
	});
