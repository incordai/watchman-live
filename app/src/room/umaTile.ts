// Copyright (c) 2026-2027 Incord Ai.
// https://incord.ai
//
// SPDX-License-Identifier: MIT OR Apache-2.0

/**
 * Watchman Live — Uma Animated Icon & Blob Tile Renderer.
 *
 * Draws Uma's signature clay-orange / warm-amber organic breathing blob & icon
 * onto an offscreen canvas so Uma sits inside the exact same spatial tile UI as
 * team video tiles (rounded corners, jelly drag/zoom physics, audio-reactive
 * perimeter ripple) without needing a fake webcam.
 */

export type UmaLiveState = "idle" | "listening" | "thinking" | "speaking";

export interface UmaTileDrawOptions {
	ctx: CanvasRenderingContext2D;
	width: number;
	height: number;
	timeSec: number;
	audioLevel: number;
	state: UmaLiveState;
	label?: string;
}

const PALETTES: Record<UmaLiveState, { core: string; mid: string; glow: string; bgTop: string; bgBottom: string }> = {
	idle: {
		core: "#f28b5b",
		mid: "#d9653b",
		glow: "rgba(224, 115, 74, 0.45)",
		bgTop: "#141114",
		bgBottom: "#0a090c",
	},
	listening: {
		core: "#6ee7b7",
		mid: "#10b981",
		glow: "rgba(16, 185, 129, 0.50)",
		bgTop: "#0d1715",
		bgBottom: "#080d0c",
	},
	thinking: {
		core: "#fbbf24",
		mid: "#ea580c",
		glow: "rgba(251, 191, 36, 0.50)",
		bgTop: "#17120c",
		bgBottom: "#0b0907",
	},
	speaking: {
		core: "#ff9a6c",
		mid: "#e06438",
		glow: "rgba(249, 115, 22, 0.62)",
		bgTop: "#1a110e",
		bgBottom: "#0b0809",
	},
};

const STATE_LABEL: Record<UmaLiveState, string> = {
	idle: "Uma · Ready",
	listening: "Uma · Listening",
	thinking: "Uma · Thinking…",
	speaking: "Uma · Speaking",
};

/** Draws one frame of Uma's reactive icon/blob tile onto a 2D canvas. */
export function drawUmaBlobFrame({
	ctx,
	width,
	height,
	timeSec,
	audioLevel,
	state,
	label,
}: UmaTileDrawOptions): void {
	const pal = PALETTES[state];
	const lvl = Math.max(0, Math.min(1, audioLevel));

	// Dark studio gradient backdrop matching hang.live's dark spatial aesthetic.
	const bg = ctx.createLinearGradient(0, 0, 0, height);
	bg.addColorStop(0, pal.bgTop);
	bg.addColorStop(1, pal.bgBottom);
	ctx.fillStyle = bg;
	ctx.fillRect(0, 0, width, height);

	const cx = width * 0.5;
	const cy = height * 0.47;
	const baseR = Math.min(width, height) * 0.25;

	// Outer ambient halo that breathes with Uma's voice audio level.
	const haloR = baseR * (1.55 + lvl * 0.45 + Math.sin(timeSec * 2.1) * 0.05);
	const halo = ctx.createRadialGradient(cx, cy, baseR * 0.2, cx, cy, haloR);
	halo.addColorStop(0, pal.glow);
	halo.addColorStop(1, "rgba(0, 0, 0, 0)");
	ctx.fillStyle = halo;
	ctx.beginPath();
	ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
	ctx.fill();

	// Organic morphing clay-orange blob silhouette (8-harmonic smooth closed loop).
	const points = 64;
	const wobbleAmp = state === "speaking" ? 0.09 + lvl * 0.14 : state === "thinking" ? 0.075 : 0.045 + lvl * 0.07;
	const speed = state === "speaking" ? 4.2 : state === "thinking" ? 3.2 : 1.7;

	ctx.save();
	ctx.beginPath();
	for (let i = 0; i <= points; i++) {
		const theta = (i / points) * Math.PI * 2;
		const wave =
			Math.sin(theta * 3 + timeSec * speed) * wobbleAmp +
			Math.cos(theta * 5 - timeSec * speed * 0.7) * (wobbleAmp * 0.55);
		const r = baseR * (1 + lvl * 0.14 + wave);
		const x = cx + Math.cos(theta) * r;
		const y = cy + Math.sin(theta) * r;
		if (i === 0) ctx.moveTo(x, y);
		else ctx.lineTo(x, y);
	}
	ctx.closePath();

	const bodyGrad = ctx.createRadialGradient(
		cx - baseR * 0.28,
		cy - baseR * 0.3,
		baseR * 0.1,
		cx,
		cy,
		baseR * 1.25,
	);
	bodyGrad.addColorStop(0, pal.core);
	bodyGrad.addColorStop(1, pal.mid);
	ctx.fillStyle = bodyGrad;
	ctx.fill();
	ctx.restore();

	// Expressive Watchman Uma icon eyes inside the blob.
	const eyeOffsetX = baseR * 0.28;
	const eyeY = cy - baseR * 0.04 + (state === "thinking" ? -baseR * 0.08 : 0);
	const blinkCycle = timeSec % 4.6;
	const blinkScale = blinkCycle > 4.46 ? 0.15 : 1;
	const eyeRx = baseR * 0.085;
	const eyeRy = baseR * (state === "speaking" ? 0.115 : 0.105) * blinkScale;

	ctx.fillStyle = "rgba(18, 12, 10, 0.88)";
	for (const sign of [-1, 1]) {
		ctx.beginPath();
		ctx.ellipse(cx + sign * eyeOffsetX, eyeY, eyeRx, Math.max(1.5, eyeRy), 0, 0, Math.PI * 2);
		ctx.fill();
	}

	// Subtle live voice equalizer bars below the blob when speaking or listening.
	const bars = 7;
	const barSpacing = baseR * 0.16;
	const barsY = cy + baseR * 0.56;
	for (let i = 0; i < bars; i++) {
		const dist = Math.abs(i - (bars - 1) / 2);
		const energy = state === "speaking" || state === "listening" ? 0.25 + lvl * 0.95 : 0.12;
		const h =
			Math.max(
				3,
				baseR * 0.22 * energy * (1 - dist * 0.16) * (0.65 + 0.35 * Math.sin(timeSec * 8 + i * 1.1)),
			);
		const bx = cx + (i - (bars - 1) / 2) * barSpacing;
		ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
		ctx.beginPath();
		ctx.roundRect(bx - 2.2, barsY - h * 0.5, 4.4, h, 2.2);
		ctx.fill();
	}

	// Crisp state subtitle at the bottom of Uma's tile.
	ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
	ctx.font = `600 ${Math.max(12, Math.round(width * 0.042))}px system-ui, -apple-system, sans-serif`;
	ctx.textAlign = "center";
	ctx.textBaseline = "bottom";
	ctx.fillText(label || STATE_LABEL[state], cx, height - Math.max(14, height * 0.05));
}
