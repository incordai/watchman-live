import { describe, expect, test } from "bun:test";
import { computeGridLayout, findNearestSlotIndex, type GridTileRect, reorderGridItems } from "./gridLayout";

function overlaps(a: GridTileRect, b: GridTileRect): boolean {
	return a.x < b.x + b.w - 0.5 && a.x + a.w > b.x + 0.5 && a.y < b.y + b.h - 0.5 && a.y + a.h > b.y + 0.5;
}

describe("watchman-live gridLayout (mobile + desktop web)", () => {
	test("mobile portrait camera view has zero overlap and clears right rail + bottom chat", () => {
		const solo = computeGridLayout({
			count: 1,
			stageWidth: 390,
			stageHeight: 740,
			mobile: true,
			fitAll: false,
		});
		expect(solo.slots).toHaveLength(1);
		const t = solo.slots[0];
		expect(t.h).toBeGreaterThan(t.w);
		expect(t.x + t.w).toBeLessThanOrEqual(390 - 60);
		expect(t.y + t.h).toBeLessThanOrEqual(740 - 68);
	});

	test("mobile scroll mode never overlaps tiles and enables vertical scroll for many participants", () => {
		const many = computeGridLayout({
			count: 8,
			stageWidth: 390,
			stageHeight: 700,
			mobile: true,
			fitAll: false,
		});
		expect(many.maxScrollY).toBeGreaterThan(0);
		for (let i = 0; i < many.slots.length; i++) {
			expect(many.slots[i].h).toBeGreaterThan(many.slots[i].w);
			for (let j = i + 1; j < many.slots.length; j++) {
				expect(overlaps(many.slots[i], many.slots[j])).toBe(false);
			}
		}
	});

	test("desktop web scroll mode never overlaps tiles and centers solo user", () => {
		const solo = computeGridLayout({
			count: 1,
			stageWidth: 1440,
			stageHeight: 820,
			mobile: false,
			fitAll: false,
		});
		expect(solo.maxScrollY).toBe(0);
		expect(solo.slots[0].x).toBeGreaterThan(24);

		const many = computeGridLayout({
			count: 9,
			stageWidth: 1280,
			stageHeight: 680,
			mobile: false,
			fitAll: false,
		});
		expect(many.maxScrollY).toBeGreaterThan(0);
		for (let i = 0; i < many.slots.length; i++) {
			for (let j = i + 1; j < many.slots.length; j++) {
				expect(overlaps(many.slots[i], many.slots[j])).toBe(false);
			}
		}
	});

	test("fitAll shrinks every tile onto one screen with zero scroll on both mobile and desktop web", () => {
		for (const cfg of [
			{ stageWidth: 390, stageHeight: 700, mobile: true, padRight: 68, padBottom: 74 },
			{ stageWidth: 1280, stageHeight: 720, mobile: false, padRight: 24, padBottom: 84 },
		]) {
			const small = computeGridLayout({ count: 2, ...cfg, fitAll: true });
			const crowd = computeGridLayout({ count: 10, ...cfg, fitAll: true });
			expect(crowd.maxScrollY).toBe(0);
			expect(crowd.slots[0].w * crowd.slots[0].h).toBeLessThan(small.slots[0].w * small.slots[0].h);
			for (let i = 0; i < crowd.slots.length; i++) {
				const s = crowd.slots[i];
				expect(s.x + s.w).toBeLessThanOrEqual(cfg.stageWidth - cfg.padRight + 1);
				expect(s.y + s.h).toBeLessThanOrEqual(cfg.stageHeight - cfg.padBottom + 1);
				for (let j = i + 1; j < crowd.slots.length; j++) {
					expect(overlaps(s, crowd.slots[j])).toBe(false);
				}
			}
		}
	});

	test("reorders tiles cleanly when dragged to another slot", () => {
		const slots = computeGridLayout({
			count: 4,
			stageWidth: 1280,
			stageHeight: 720,
			mobile: false,
			fitAll: true,
		}).slots;
		expect(findNearestSlotIndex(slots, slots[2].x + 20, slots[2].y + 20)).toBe(2);
		expect(reorderGridItems(["u1", "u2", "u3", "u4"], 0, 2)).toEqual(["u2", "u3", "u1", "u4"]);
	});
});
