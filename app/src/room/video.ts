import { type Effect, Signal } from "@moq/signals";
import { randomAvatar } from "../random";
import Settings from "../settings";
import type { Broadcast } from "./broadcast";
import { fade, timestamp } from "./canvas";
import { Vector } from "./geometry";
import type { GLContext } from "./gl/context";
import * as Sanitize from "./sanitize";

/** One tile's textures on a live GL context. */
export class Textures {
	gl: WebGL2RenderingContext;
	/** The latest video frame. */
	frame: WebGLTexture;
	/** The avatar shown without video. */
	avatar: WebGLTexture;

	constructor(context: GLContext) {
		const gl = context.gl;
		this.gl = gl;
		this.frame = gl.createTexture();
		this.avatar = gl.createTexture();

		// Start each as a transparent pixel so it is renderable before its first upload.
		const empty = new Uint8Array([0, 0, 0, 0]);
		for (const texture of [this.frame, this.avatar]) {
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, empty);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		}
		gl.bindTexture(gl.TEXTURE_2D, null);
	}

	/** Replace a texture's contents with `source`. */
	upload(texture: WebGLTexture, source: TexImageSource) {
		const gl = this.gl;
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
		gl.bindTexture(gl.TEXTURE_2D, null);
	}

	close() {
		this.gl.deleteTexture(this.frame);
		this.gl.deleteTexture(this.avatar);
	}
}

/** A tile's video: the latest frame, or the avatar without one. */
export class Video {
	// We don't use the Video renderer that comes with hang because it assumes a single video source.
	// So we use the Video class directly to get individual frames.
	broadcast: Broadcast;

	// The avatar URL last shown, kept while the user details are missing.
	#avatar?: string;

	// The size of the avatar in pixels.
	avatarSize = new Signal<Vector | undefined>(undefined);

	// The actual uploaded GPU texture dimensions of the latest VideoFrame (for exact aspect-cover UV cropping).
	frameSize = Vector.create(0, 0);

	// Reused 2D canvas used to normalize rotated/non-square mobile VideoFrames into exact upright textures.
	#uploadCanvas?: HTMLCanvasElement;
	#uploadCtx?: CanvasRenderingContext2D | null;

	// The desired size of the video in pixels.
	targetSize = new Signal<Vector>(Vector.create(128, 128));

	// Time-based transition tracking (in milliseconds)
	#frameTransition: DOMHighResTimeStamp = 0;
	frameActive: boolean = false;

	// Computed opacity values (calculated once per frame instead of per pixel)
	frameOpacity: number = 0;

	/** This tile's textures on the live GL context, unset while it is lost. */
	textures = new Signal<Textures | undefined>(undefined);

	// Render avatars at this size
	#renderSize = new Signal<number>(128);

	constructor(broadcast: Broadcast) {
		this.broadcast = broadcast;

		// Set up texture upload effects
		this.broadcast.signals.run(this.#runTextures.bind(this));
		this.broadcast.signals.run(this.#runFrame.bind(this));
		this.broadcast.signals.run(this.#runAvatar.bind(this));
		this.broadcast.signals.run(this.#runTargetSize.bind(this));

		this.broadcast.signals.run(this.#runRenderSize.bind(this));
	}

	// Each new context needs its own textures, which the upload effects then fill again.
	#runTextures(effect: Effect) {
		const context = effect.get(this.broadcast.canvas.context);
		if (!context) return;

		const textures = new Textures(context);
		effect.cleanup(() => textures.close());
		effect.set(this.textures, textures);
	}

	#runAvatar(effect: Effect) {
		// The peer chose this URL, so load it only from our own origins; anywhere else would learn our IP.
		const safe = Sanitize.peerAvatar(effect.get(this.broadcast.source.user.avatar));

		// Keep the last avatar while the user details are missing, and pick a random one only for a tile that never had one.
		const avatar = safe || this.#avatar || randomAvatar();
		this.#avatar = avatar;

		// TODO only set the avatar if it successfully loads
		const newAvatar = new Image();

		// An SVG may have no intrinsic size, so give it the largest size we render at.
		if (avatar.endsWith(".svg")) {
			newAvatar.width = 512;
			newAvatar.height = 512;
		}

		newAvatar.src = avatar;

		// Once the avatar loads, upload it to the texture
		effect.event(newAvatar, "load", () => {
			// Not reset when the avatar changes, so the old one shows until the new one loads.
			this.avatarSize.set(
				Vector.create(newAvatar.naturalWidth || newAvatar.width, newAvatar.naturalHeight || newAvatar.height),
			);

			effect.run((effect) => {
				const textures = effect.get(this.textures);
				if (!textures) return;

				const size = effect.get(this.#renderSize);
				const canvas = document.createElement("canvas");
				canvas.width = size;
				canvas.height = size;
				const ctx = canvas.getContext("2d");
				if (!ctx) throw new Error("Failed to get context");
				ctx.drawImage(newAvatar, 0, 0, size, size);

				textures.upload(textures.avatar, canvas);
			});
		});
	}

	#runTargetSize(effect: Effect) {
		const viewport = effect.get(this.broadcast.canvas.viewport);
		const isScreenShare = /(?:^|\/)screen(?:\.hang)?$/.test(this.broadcast.path);
		const isProfilePreview = this.broadcast.path === "local";
		const isMobileViewport =
			!isProfilePreview && viewport.x > 0 && viewport.y > 0 && Math.min(viewport.x, viewport.y) <= 640;

		if (isMobileViewport && !isScreenShare) {
			// Mobile Portrait -> 6:9 vertical story-style tile; Mobile Landscape (rotated) -> 1:1 square tile.
			if (viewport.y > viewport.x) {
				this.targetSize.set(Vector.create(480, 720));
			} else {
				this.targetSize.set(Vector.create(540, 540));
			}
			return;
		}

		const display = effect.get(this.broadcast.source.video.display);
		if (display) {
			this.targetSize.set(Vector.create(display.width, display.height));
			return;
		}

		const avatar = effect.get(this.avatarSize);
		if (avatar) {
			// If the avatar is larger than 256x256, then shrink it to match the target area.
			const ratio = Math.sqrt(avatar.x * avatar.y) / 256;
			this.targetSize.set(avatar.div(ratio));
			return;
		}

		this.targetSize.set(Vector.create(128, 128));
	}

	#runFrame(effect: Effect) {
		const frame = effect.get(this.broadcast.source.video.frame);
		const rawRot = effect.get(this.broadcast.source.video.rotation) ?? 0;

		if (!!frame !== this.frameActive) {
			this.#frameTransition = timestamp();
			this.frameActive = !!frame;
		}

		const textures = effect.get(this.textures);
		if (frame && textures) {
			const rot = ((Math.round(rawRot / 90) * 90) % 360 + 360) % 360;
			const dispW = frame.displayWidth || frame.codedWidth;
			const dispH = frame.displayHeight || frame.codedHeight;
			const viewport = this.broadcast.canvas.viewport.peek();
			const isMobile = viewport.x > 0 && viewport.y > 0 && Math.min(viewport.x, viewport.y) <= 640;
			const needsNormalize =
				rot !== 0 ||
				isMobile ||
				dispW !== frame.codedWidth ||
				dispH !== frame.codedHeight;

			if (needsNormalize && dispW > 0 && dispH > 0) {
				const swapped = rot === 90 || rot === 270;
				const uprightW = swapped ? dispH : dispW;
				const uprightH = swapped ? dispW : dispH;
				const scale = Math.min(1, 1080 / Math.max(uprightW, uprightH));
				const targetW = Math.max(2, Math.round(uprightW * scale));
				const targetH = Math.max(2, Math.round(uprightH * scale));

				if (!this.#uploadCanvas) {
					this.#uploadCanvas = document.createElement("canvas");
					this.#uploadCtx = this.#uploadCanvas.getContext("2d");
				}
				if (this.#uploadCanvas.width !== targetW || this.#uploadCanvas.height !== targetH) {
					this.#uploadCanvas.width = targetW;
					this.#uploadCanvas.height = targetH;
				}
				const ctx = this.#uploadCtx;
				if (ctx) {
					ctx.save();
					ctx.setTransform(1, 0, 0, 1, 0, 0);
					if (rot === 0) {
						ctx.drawImage(frame, 0, 0, targetW, targetH);
					} else {
						const drawW = swapped ? targetH : targetW;
						const drawH = swapped ? targetW : targetH;
						ctx.translate(targetW / 2, targetH / 2);
						ctx.rotate((rot * Math.PI) / 180);
						ctx.drawImage(frame, -drawW / 2, -drawH / 2, drawW, drawH);
					}
					ctx.restore();
					this.frameSize = Vector.create(targetW, targetH);
					textures.upload(textures.frame, this.#uploadCanvas);
					return;
				}
			}

			if (dispW > 0 && dispH > 0) {
				this.frameSize = Vector.create(dispW, dispH);
			}
			textures.upload(textures.frame, frame);
		}
	}

	#runRenderSize(effect: Effect) {
		const scale = effect.get(Settings.render.scale);
		const target = effect.get(this.broadcast.bounds).size;
		const size = Math.sqrt(target.x * target.y) * scale;
		// Increase to the nearest power of 2
		const power = Math.ceil(Math.log2(size));
		this.#renderSize.set(Math.min(2 ** power, 512 * scale));
	}

	// Update opacity values based on current time (called once per frame)
	tick(now: DOMHighResTimeStamp) {
		this.frameOpacity = fade(this.frameActive, this.#frameTransition, now);
	}
}
