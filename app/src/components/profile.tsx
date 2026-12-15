import * as Clock from "@moq/clock";
import { Effect } from "@moq/signals";
import { type JSX, onCleanup, Show } from "solid-js";
import { Camera, Microphone } from "../controls";
import { randomAvatar, randomName } from "../random";
import { Canvas } from "../room/canvas";
import type { HangLocalSource, Local } from "../room/local";
import { Sound } from "../room/sound";
import { Space } from "../room/space";
import { solid } from "../util/solid";
import Settings from "../settings";

/** The local user's profile editor with a live preview tile; pass the page's `sound` when it has one to share. */
export default function Profile(props: { local: Local; sound?: Sound }): JSX.Element {
	const canvas = document.createElement("canvas");
	canvas.classList.add("absolute", "inset-0", "w-full", "h-full", "block");

	const local = new LocalPreview(canvas, props.local.camera, props.sound);
	onCleanup(() => local.close());

	const handleRandomAvatar = () => {
		const avatar = Settings.account.avatar.peek();

		while (true) {
			const newAvatar = randomAvatar();
			if (newAvatar !== avatar) {
				Settings.account.avatar.set(newAvatar);
				break;
			}
		}
	};

	const handleRandomName = () => {
		const name = Settings.account.name.peek();

		while (true) {
			const newName = randomName();
			if (newName !== name) {
				Settings.account.name.set(newName);
				break;
			}
		}
	};

	const guestName = solid(Settings.account.name);

	return (
		<div class="flex flex-col items-center mb-4 space-y-4">
			<div class="flex self-start items-center gap-2 text-xl font-semibold mb-4 underline decoration-blue-500/80 underline-offset-2">
				<span class="icon-[mdi--account] text-blue-500" />
				Your Profile
			</div>

			{/* Avatar/Video Preview */}

			<Show when={local.canvas.supported} fallback={<p>Camera preview needs WebGL2.</p>}>
				<div class="relative text-center">
					<div class="relative w-64 h-64 rounded-3xl overflow-hidden flex items-center justify-center">{canvas}</div>
				</div>
			</Show>

			{/* Guest display name (auto-filled randomly; editable with zero login required) */}
			<input
				type="text"
				value={guestName() ?? ""}
				onInput={(e) => Settings.account.name.set(e.currentTarget.value)}
				placeholder="Your display name"
				aria-label="Your display name"
				maxLength={40}
				class="w-full max-w-xs rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2 text-center text-sm font-medium text-white placeholder:text-white/40 outline-none focus:border-blue-400/70"
			/>

			{/* Media Controls */}
			<div class="flex gap-3 justify-center mb-6">
				<Microphone local={props.local} />
				<Camera local={props.local} />
			</div>

			<div class="flex gap-3">
				<button
					type="button"
					onClick={handleRandomAvatar}
					class="px-4 py-2 bg-gray-600 hover:bg-gray-700 text-white rounded-xl font-medium transition-all transform hover:scale-105 cursor-pointer flex items-center gap-2"
				>
					<span class="icon-[mdi--dice-multiple] w-4 h-4" />
					Avatar
				</button>

				<button
					type="button"
					onClick={handleRandomName}
					class="px-4 py-2 bg-gray-600 hover:bg-gray-700 text-white rounded-xl font-medium transition-all transform hover:scale-105 cursor-pointer flex items-center gap-2"
				>
					<span class="icon-[mdi--dice-multiple] w-4 h-4" />
					Name
				</button>
			</div>
		</div>
	);
}

/**
 * LocalPreview manages a small canvas preview of the local camera broadcast
 * before joining a room. It creates a minimal broadcast instance and renders
 * it continuously to a canvas element.
 */
class LocalPreview {
	canvas: Canvas;
	space?: Space;

	// A muted sound of our own, only when the page has none to share.
	#sound?: Sound;

	signals = new Effect();

	constructor(element: HTMLCanvasElement, camera: HangLocalSource, shared?: Sound) {
		// Create a minimal canvas without the background effects
		this.canvas = new Canvas(element);
		if (!this.canvas.supported) return;

		// Share the page's sound rather than opening another AudioContext.
		const sound = shared ?? new Sound();
		if (!shared) this.#sound = sound;

		const space = new Space(this.canvas, sound, {
			// Not elegant, but disable some of the functionality for this profile preview.
			profile: true,
		});
		this.space = space;

		const broadcast = space.add("local", camera);
		this.signals.cleanup(() => space.remove("local"));

		this.signals.run((effect: Effect) => {
			const position = effect.get(broadcast.position);
			if (position.x === 0 && position.y === 0 && position.s === 1) return;

			// Reset the position after 2 seconds.
			effect.timer(() => {
				broadcast.position.set({
					x: 0,
					y: 0,
					z: 0,
					s: 1,
				});
			}, Clock.Duration.millis(2000));
		});
	}

	close() {
		this.signals.close();
		this.space?.close();
		this.canvas.close();
		this.#sound?.close();
	}
}
