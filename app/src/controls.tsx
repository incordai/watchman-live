import { Computed, type Getter } from "@moq/signals";
import {
	type Accessor,
	createEffect,
	createMemo,
	createSelector,
	createSignal,
	createUniqueId,
	Match,
	onCleanup,
	onMount,
	Show,
	Switch,
} from "solid-js";
import type { JSX } from "solid-js/jsx-runtime";
import type * as Api from "./api";
import * as Capture from "./capture";
import { StreamButton } from "./components/stream";
import Tooltip from "./components/tooltip";
import type { Room } from "./room";
import { detach, level } from "./room/audio";
import type { Canvas } from "./room/canvas";
import type { HangLocalSource, Local } from "./room/local";
import type { Space } from "./room/space";
import {
	downloadRecording,
	formatRecordingDuration,
	type LiveMode,
	MeetingRecorder,
	type RecorderState,
} from "./room/recorder";
import { decodeAndIngestMeetingForUma } from "./room/umaDecode";
import Settings, { Modal } from "./settings";
import * as Speaker from "./speaker";
import { isMobile } from "./util/mobile";
import { onClickOutside, solid } from "./util/solid";

// The room's toolbar for publishing and settings:
// - Mobile: ALL controls in a single vertical right-side rail; ONLY chat input at the bottom.
// - Desktop / Web: left publish controls, center chat input, right room controls + Fit-All toggle.
export function Controls(props: {
	name: string;
	mode?: LiveMode;
	room: Room;
	local: Local;
	canvas: Canvas;
	policy?: Accessor<Api.RoomPolicySnapshot | null>;
	onToggleSpeakRequest?: () => void;
}): JSX.Element {
	const mobile = isMobile();

	const speakButton = () => (
		<Show when={props.policy?.()?.audioMode === "hard_mute" && !props.policy?.()?.canUnmute}>
			<Tooltip
				content={
					props.policy?.()?.speakRequested
						? "Hand raised — tap to cancel speak request"
						: "Request to speak (host must approve)"
				}
				position="top"
			>
				<button
					type="button"
					onClick={() => props.onToggleSpeakRequest?.()}
					class="flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-sm font-medium backdrop-blur-sm transition-all cursor-pointer"
					classList={{
						"border-amber-400/70 bg-amber-500/25 text-amber-200": Boolean(props.policy?.()?.speakRequested),
						"border-white/25 bg-black/55 text-white hover:bg-white/15": !props.policy?.()?.speakRequested,
					}}
					aria-label="Request to speak"
				>
					<span class="icon-[mdi--hand-back-right-outline] text-lg" />
					<span class={mobile() ? "sr-only" : undefined}>
						{props.policy?.()?.speakRequested ? "Hand Raised" : "Request to Speak"}
					</span>
				</button>
			</Tooltip>
		</Show>
	);

	return (
		<>
			<ScrollTrack space={props.room.space} mobile={mobile} />

			<Show
				when={mobile()}
				fallback={
					<>
						{/* Desktop Left: Publish section */}
						<div class="fixed bottom-0 left-0 z-[11] flex items-end gap-4 p-4 text-shadow-lg text-xl pointer-events-auto leading-none">
							<div class="flex gap-4 items-end">
								<Microphone
									local={props.local}
									lockedByHost={() => {
										const p = props.policy?.();
										return Boolean(p && p.audioMode === "hard_mute" && !p.canUnmute);
									}}
								/>
								{speakButton()}
								<Camera local={props.local} room={props.room} />
								<Screen local={props.local} room={props.room} />
							</div>
						</div>

						{/* Desktop Center: Chat */}
						<div class="fixed bottom-0 left-1/2 z-[10] -translate-x-1/2 p-4 text-shadow-lg text-xl pointer-events-auto leading-none flex items-end">
							<Chat broadcast={props.local.camera} room={props.room} />
						</div>

						{/* Desktop Right: Room & layout controls */}
						<div class="fixed bottom-0 right-0 z-[11] flex items-end gap-4 p-4 text-shadow-lg text-xl pointer-events-auto leading-none">
							<div class="flex flex-wrap justify-end min-w-0 gap-3 items-end">
								<RecordAndDecodeButton
									name={props.name}
									mode={props.mode ?? "team"}
									room={props.room}
									canvas={props.canvas}
								/>
								<FitAllButton space={props.room.space} />
								<Volume />
								<Advanced />
								<Fullscreen canvas={props.canvas} />
							</div>
						</div>
					</>
				}
			>
				{/* Mobile Right-Side FIXED Vertical Rail: ALL controls, zero scrollbars */}
				<div
					data-live-mobile-right-rail="true"
					class="fixed right-2 top-1/2 z-[12] flex -translate-y-1/2 flex-col items-center gap-1 overflow-visible rounded-2xl border border-white/15 bg-black/75 p-1 text-lg leading-none pointer-events-auto backdrop-blur-md"
				>
					<Microphone
						local={props.local}
						compact
						lockedByHost={() => {
							const p = props.policy?.();
							return Boolean(p && p.audioMode === "hard_mute" && !p.canUnmute);
						}}
					/>
					{speakButton()}
					<Camera local={props.local} room={props.room} compact />
					<Screen local={props.local} room={props.room} />
					<div class="my-0.5 h-px w-5 bg-white/15" />
					<RecordAndDecodeButton
						name={props.name}
						mode={props.mode ?? "team"}
						room={props.room}
						canvas={props.canvas}
						compact
					/>
					<FitAllButton space={props.room.space} />
					<Volume compact />
					<Advanced />
					<Fullscreen canvas={props.canvas} />
					<a
						href="/"
						aria-label="Leave meeting"
						title="Leave meeting"
						class="flex items-center justify-center rounded p-1.5 text-red-400 hover:bg-red-500/20 transition-all cursor-pointer"
					>
						<span class="icon-[mdi--exit-run]" />
					</a>
				</div>

				{/* Mobile Bottom: ONLY chat input */}
				<div
					data-live-mobile-bottom-chat="true"
					class="fixed inset-x-3 bottom-3 z-[10] flex justify-center pointer-events-none leading-none"
				>
					<div class="w-full max-w-[320px] pointer-events-auto rounded-xl border border-white/15 bg-black/65 px-2 backdrop-blur-md">
						<Chat broadcast={props.local.camera} room={props.room} />
					</div>
				</div>
			</Show>
		</>
	);
}

// Briefly announces a device being plugged in or removed, returning [active, message].
function deviceToast(available: () => MediaDeviceInfo[] | undefined, kind: "Microphone" | "Camera") {
	const [message, setMessage] = createSignal("");
	let timer: ReturnType<typeof setTimeout> | undefined;
	onCleanup(() => clearTimeout(timer));

	let previous = available()?.length ?? 0;
	createEffect(() => {
		const count = available()?.length ?? 0;
		if (count !== previous && previous !== 0) {
			setMessage(count > previous ? `New ${kind.toLowerCase()} detected` : `${kind} disconnected`);
			clearTimeout(timer);
			timer = setTimeout(() => setMessage(""), 5000);
		}
		previous = count;
	});

	return [() => message() !== "", message] as const;
}

function CaptureStatus(props: {
	kind: "Camera" | "Microphone";
	pending: boolean;
	unavailable: boolean;
	error: Error | undefined;
	retry: () => void;
	symbolOnly?: boolean;
}): JSX.Element {
	const status = createUniqueId();
	return (
		<>
			<span id={status} role="status" class="sr-only" aria-atomic="true">
				{props.error
					? `${props.kind} could not start. ${props.error.message}`
					: props.unavailable
						? `No ${props.kind.toLowerCase()} found.`
						: props.pending
							? `Starting ${props.kind.toLowerCase()}…`
							: ""}
			</span>
			<Show when={props.error}>
				{(error) => (
					<button
						type="button"
						onClick={props.retry}
						title={`${props.kind} issue: ${error().message} — tap to retry`}
						class={
							props.symbolOnly
								? "absolute -top-1 -left-1 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] text-white shadow cursor-pointer"
								: "self-center flex h-6 w-6 items-center justify-center rounded-full bg-red-500/20 text-red-300 hover:bg-red-500/35 cursor-pointer"
						}
						aria-label={`Retry ${props.kind.toLowerCase()}`}
						aria-describedby={status}
					>
						<span class="icon-[mdi--refresh]" />
					</button>
				)}
			</Show>
		</>
	);
}

// The microphone toggle and device picker, which retries a failed capture.
export function Microphone(props: { local: Local; lockedByHost?: Accessor<boolean>; compact?: boolean }): JSX.Element {
	const failed = new Computed((effect) => Capture.failure(effect.get(props.local.microphone.out.state)));
	onCleanup(() => failed.close());
	const retry = new Capture.Retry({
		enabled: props.local.core.microphone.enabled,
		error: failed,
		settings: [
			Settings.microphone.device,
			props.local.microphone.device.preferred,
			props.local.microphone.constraints,
		],
	});
	onCleanup(() => retry.close());
	const locked = () => Boolean(props.lockedByHost?.());
	const toggle = () => {
		if (locked()) {
			props.local.core.microphone.enabled.set(false);
			return;
		}
		if (state() === "failed") {
			retry.start();
			return;
		}
		props.local.core.microphone.enabled.update((prev: boolean) => !prev);
	};
	const root = solid(props.local.camera.audio.root);
	const source = solid(props.local.microphone.out.source);
	const error = solid(failed);

	const [showMenu, setShowMenu] = createSignal(false);
	const volume = solid(Settings.microphone.gain);

	// Use device signals from the Device API
	const device = props.local.microphone.device;
	const enabled = solid(props.local.core.microphone.enabled);
	const available = solid(device.out.available);
	// A known-empty device list explains a capture failure better than Retry.
	const state = createMemo(() =>
		!enabled()
			? "off"
			: source()
				? "live"
				: available()?.length === 0
					? "unavailable"
					: error()
						? "failed"
						: "pending",
	);
	const requested = createSelector(solid(device.out.requested));
	const active = createSelector(solid(device.out.active));

	const [deviceChangeIndicator, deviceChangeMessage] = deviceToast(available, "Microphone");

	// Disabling closes the menu instead of leaving it to reopen on the next enable.
	createEffect(() => {
		if (!enabled()) setShowMenu(false);
	});

	// Close menu when clicking outside
	let menuRef: HTMLDivElement | undefined;
	let buttonRef: HTMLButtonElement | undefined;

	onClickOutside(
		() => [menuRef, buttonRef],
		() => setShowMenu(false),
	);

	// Request permissions
	const requestPermissions = () => {
		device.requestPermission();
	};

	// Handle device selection
	const selectDevice = (deviceId: string) => {
		if (enabled() && deviceId === Settings.microphone.device.peek()) {
			// Selecting the requested device again disables even a pending capture.
			props.local.core.microphone.enabled.set(false);
			Settings.microphone.device.set(undefined);
		} else {
			// Different device or mic is disabled - enable it
			Settings.microphone.device.set(deviceId);
			props.local.core.microphone.enabled.set(true);
		}
	};

	return (
		<div class="flex items-start pointer-events-auto relative">
			<CaptureStatus
				kind="Microphone"
				pending={state() === "pending"}
				unavailable={state() === "unavailable"}
				error={state() === "failed" ? error() : undefined}
				retry={() => retry.start()}
				symbolOnly={props.compact}
			/>
			<Tooltip
				content={
					locked()
						? "Mic locked by host (Hard Mute) — tap Request to Speak"
						: enabled()
							? "Disable microphone"
							: "Enable microphone"
				}
				position="top"
			>
				<button
					type="button"
					onClick={toggle}
					disabled={locked()}
					class="relative border hover:bg-gray-700 transition-all cursor-pointer p-2 backdrop-blur-sm bg-transparent rounded"
					role="switch"
					aria-checked={enabled()}
					aria-busy={state() === "pending"}
					data-state={state()}
					aria-label="Toggle microphone"
					classList={{
						"border-white": !!root(),
						"border-transparent": !root(),
						"text-red-500": root() && volume() === 0,
						"opacity-50 cursor-not-allowed text-amber-300": locked(),
					}}
				>
					<Visualize audio={props.local.camera.audio} />
					<span
						class={
							locked()
								? "icon-[mdi--microphone-off]"
								: state() === "pending"
									? "icon-[mdi--loading] animate-spin"
									: state() === "failed"
										? "icon-[mdi--microphone-message]"
										: source()
											? "icon-[mdi--microphone]"
											: "icon-[mdi--microphone-off]"
						}
					/>
				</button>
			</Tooltip>
			<Show when={enabled() && !props.compact}>
				<Tooltip
					content={deviceChangeMessage() || "Microphone settings"}
					position="top"
					force={deviceChangeIndicator()}
				>
					<button
						ref={buttonRef}
						type="button"
						onClick={() => setShowMenu(!showMenu())}
						class="text-xs hover:bg-white/10 transition-all cursor-pointer p-1 backdrop-blur-sm bg-transparent rounded mt-1"
						aria-label="Microphone settings"
						aria-expanded={showMenu()}
						classList={{
							"animate-pulse": deviceChangeIndicator(),
						}}
					>
						<span class={showMenu() ? "icon-[mdi--chevron-up]" : "icon-[mdi--chevron-down]"} />
					</button>
				</Tooltip>
			</Show>
			<Show when={enabled() && showMenu()}>
				<div
					ref={menuRef}
					class="absolute bottom-full mb-2 left-0 min-w-80 max-w-[calc(100vw-2rem)] bg-black/90 backdrop-blur-lg rounded-lg border border-white/30 shadow-2xl p-4 z-50 flex flex-col gap-4"
				>
					{/* Title */}
					<h3 class="text-white font-semibold mb-1 text-2xl underline decoration-link-hue underline-offset-2">
						Microphone Settings
					</h3>

					{/* Volume slider */}
					<div class="flex items-center gap-2 flex-grow">
						<span class="icon-[mdi--volume-low] text-white/80 text-sm" />
						<div class="flex-1 relative flex items-center">
							<input
								type="range"
								min="0"
								step="0.01"
								max="2"
								value={volume()}
								onInput={(e) => Settings.microphone.gain.set(Number(e.currentTarget.value))}
								class="w-full cursor-pointer h-1 bg-white/20 rounded-full appearance-none relative z-10 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:relative [&::-webkit-slider-thumb]:z-20"
								aria-label="Microphone volume"
								style={{
									background: `linear-gradient(to right, hsl(var(--link-hue) 60% 60%) 0%, hsl(var(--link-hue) 60% 60%) ${volume() * 50}%, rgba(255, 255, 255, 0.2) ${volume() * 50}%, rgba(255, 255, 255, 0.2) 100%)`,
									height: "4px",
								}}
							/>
						</div>
						<span class="icon-[mdi--volume-high] text-white/88 text-sm" />
						<span class="text-xs text-white/80 min-w-[2.5rem] text-right">
							{Math.round(volume() * 100)}%
						</span>
					</div>

					{/* Divider */}
					<div class="h-px bg-white/10" />

					{/* Device selection */}
					<div class="flex flex-col gap-1 w-full">
						<Switch>
							<Match when={available() === undefined}>
								<button
									type="button"
									onClick={requestPermissions}
									class="flex items-center justify-center gap-2 text-sm px-3 py-2.5 rounded-md bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
								>
									<span class="icon-[mdi--shield-check] text-base" />
									<span>Grant Microphone Permission</span>
								</button>
							</Match>
							<Match when={available()?.length === 0}>
								<div class="text-sm text-white/40 px-3 py-2">No devices found</div>
							</Match>
							<Match when={available()}>
								{(devices) => (
									<>
										{devices().map((dev: MediaDeviceInfo) => (
											<button
												type="button"
												onClick={() => selectDevice(dev.deviceId)}
												class="flex items-center gap-2 text-left text-sm px-3 py-2.5 rounded-md hover:bg-white/10 transition-colors cursor-pointer"
												classList={{
													"bg-white/5": active(dev.deviceId),
												}}
											>
												<span
													class="text-base"
													classList={{
														"icon-[mdi--check]": active(dev.deviceId),
														"icon-[mdi--loading] animate-spin":
															state() === "pending" &&
															requested(dev.deviceId) &&
															!active(dev.deviceId),
													}}
													style={{
														color:
															active(dev.deviceId) || requested(dev.deviceId)
																? "hsl(var(--link-hue) 60% 60%)"
																: "transparent",
													}}
												/>
												<span>{dev.label || `Microphone ${dev.deviceId.slice(0, 8)}`}</span>
											</button>
										))}
									</>
								)}
							</Match>
						</Switch>
					</div>
				</div>
			</Show>
		</div>
	);
}

// The camera toggle and device picker, which retries a failed capture.
export function Camera(props: { local: Local; room?: Room; compact?: boolean }): JSX.Element {
	const failed = new Computed((effect) => Capture.failure(effect.get(props.local.webcam.out.state)));
	onCleanup(() => failed.close());
	const retry = new Capture.Retry({
		enabled: props.local.core.camera.enabled,
		error: failed,
		settings: [Settings.camera.device, props.local.webcam.device.preferred, props.local.webcam.constraints],
	});
	onCleanup(() => retry.close());
	const toggle = () => {
		if (state() === "failed") {
			retry.start();
			return;
		}
		props.local.core.camera.enabled.update((prev: boolean) => !prev);
	};
	const media = solid(props.local.webcam.out.source);
	const enabled = solid(props.local.core.camera.enabled);
	const error = solid(failed);

	const [showMenu, setShowMenu] = createSignal(false);

	// Use device signals from the Device API
	const device = props.local.webcam.device;
	const available = solid(device.out.available);
	const noCamera = createMemo(() => enabled() && available()?.length === 0 && !media());
	// A known-empty device list explains a capture failure better than Retry.
	const state = createMemo(() =>
		!enabled() ? "off" : media() ? "live" : noCamera() ? "unavailable" : error() ? "failed" : "pending",
	);
	const requested = createSelector(solid(device.out.requested));
	const active = createSelector(solid(device.out.active));

	const [deviceChangeIndicator, deviceChangeMessage] = deviceToast(available, "Camera");

	// Turning the camera off closes its menu.
	createEffect(() => {
		if (!enabled()) setShowMenu(false);
	});

	// Close menu when clicking outside
	let menuRef: HTMLDivElement | undefined;
	let buttonRef: HTMLButtonElement | undefined;

	onClickOutside(
		() => [menuRef, buttonRef],
		() => setShowMenu(false),
	);

	// Request permissions
	const requestPermissions = () => {
		device.requestPermission();
	};

	const select = new Capture.Select({
		enabled: props.local.core.camera.enabled,
		setting: Settings.camera.device,
		requested: device.out.requested,
	});
	onCleanup(() => select.close());

	// Handle device selection
	const selectDevice = (deviceId: string) => {
		if (enabled() && deviceId === Settings.camera.device.peek()) {
			// Selecting the requested device again disables even a pending capture.
			props.local.core.camera.enabled.set(false);
			Settings.camera.device.set(undefined);
		} else if (enabled()) {
			// A live capture switches devices on its own.
			Settings.camera.device.set(deviceId);
		} else {
			select.start(deviceId);
		}
	};

	return (
		<div
			class={
				props.compact
					? "flex flex-col items-center gap-1 pointer-events-auto relative"
					: "flex items-start pointer-events-auto relative"
			}
		>
			<Show when={noCamera()}>
				<div
					title="No camera found"
					class="absolute -top-1 -left-1 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-[10px] text-black shadow"
					aria-label="No camera found"
				>
					<span class="icon-[mdi--alert]" />
				</div>
			</Show>
			<CaptureStatus
				kind="Camera"
				pending={state() === "pending"}
				unavailable={state() === "unavailable"}
				error={state() === "failed" ? error() : undefined}
				retry={() => retry.start()}
				symbolOnly={props.compact}
			/>
			<Tooltip
				content={noCamera() ? "No camera found" : enabled() ? "Disable camera" : "Enable camera"}
				position="top"
			>
				<button
					type="button"
					onClick={toggle}
					class="relative border hover:bg-gray-700 transition-all cursor-pointer p-2 backdrop-blur-sm bg-transparent rounded"
					role="switch"
					aria-checked={enabled()}
					aria-busy={state() === "pending"}
					data-state={state()}
					aria-label="Toggle camera"
					classList={{
						"border-white": !!media(),
						"border-transparent": !media(),
					}}
				>
					<span
						class={
							state() === "pending"
								? "icon-[mdi--loading] animate-spin"
								: state() === "failed"
									? "icon-[mdi--camera-off-outline]"
									: media()
										? "icon-[mdi--camera]"
										: "icon-[mdi--camera-off]"
						}
					/>
				</button>
			</Tooltip>
			{/* Shown while off too, so a camera can be picked before capture starts. On mobile compact rail, one tap flips cameras. */}
			<Show when={(available()?.length ?? 0) > 1 && !props.compact}>
				<Tooltip
					content={deviceChangeMessage() || "Camera settings"}
					position="top"
					force={deviceChangeIndicator()}
				>
					<button
						ref={buttonRef}
						type="button"
						onClick={() => setShowMenu(!showMenu())}
						class="text-xs hover:bg-white/10 transition-all cursor-pointer p-1 backdrop-blur-sm bg-transparent rounded mt-1"
						aria-label="Camera settings"
						aria-expanded={showMenu()}
						classList={{
							"animate-pulse": deviceChangeIndicator(),
						}}
					>
						<span class={showMenu() ? "icon-[mdi--chevron-up]" : "icon-[mdi--chevron-down]"} />
					</button>
				</Tooltip>
			</Show>
			{/* On mobile compact rail, tapping camera-flip opens the Camera Options popup so the user can check & choose any camera. */}
			<Show when={props.compact}>
				<button
					ref={buttonRef}
					type="button"
					onClick={() => setShowMenu((prev) => !prev)}
					aria-label="Camera options"
					title="Camera options (Front / Rear / Select camera)"
					aria-expanded={showMenu()}
					class="border transition-all cursor-pointer p-1.5 backdrop-blur-sm rounded"
					classList={{
						"border-sky-400/70 bg-sky-500/20 text-sky-200": showMenu(),
						"border-transparent bg-transparent text-white/85 hover:bg-gray-700": !showMenu(),
					}}
				>
					<span class="icon-[mdi--camera-flip]" />
				</button>
			</Show>
			<Show when={showMenu()}>
				<div
					ref={menuRef}
					data-live-camera-popup="true"
					class={
						props.compact
							? "fixed right-16 top-1/2 -translate-y-1/2 w-64 max-w-[calc(100vw-5rem)] bg-black/92 backdrop-blur-xl rounded-2xl border border-white/20 shadow-2xl p-4 z-[999]"
							: "absolute bottom-full mb-2 left-0 min-w-80 max-w-[calc(100vw-2rem)] bg-black/90 backdrop-blur-xl rounded-xl border border-white/20 shadow-2xl p-5 z-50"
					}
				>
					<div class="flex items-center justify-between mb-2.5">
						<h3 class="text-white font-semibold text-base">Camera Options</h3>
						<button
							type="button"
							onClick={() => setShowMenu(false)}
							aria-label="Close camera options"
							class="p-1 text-white/60 hover:text-white rounded cursor-pointer"
						>
							<span class="icon-[mdi--close] text-base" />
						</button>
					</div>

					<Show when={(available()?.length ?? 0) > 1}>
						<button
							type="button"
							onClick={() => {
								const devs = available() ?? [];
								if (devs.length < 2) return;
								const curId = Settings.camera.device.peek();
								const idx = devs.findIndex((d) => d.deviceId === curId || active(d.deviceId));
								const next = devs[(idx + 1 + devs.length) % devs.length];
								if (next) selectDevice(next.deviceId);
							}}
							class="mb-2 flex w-full items-center justify-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/20 transition cursor-pointer"
						>
							<span class="icon-[mdi--camera-flip] text-base" />
							<span>Switch Camera</span>
						</button>
					</Show>

					{/* Device selection */}
					<div class="flex flex-wrap gap-3">
						<div class="flex flex-col gap-1 w-full max-h-56 overflow-y-auto">
							<Switch>
								<Match when={available() === undefined}>
									<button
										type="button"
										onClick={requestPermissions}
										class="flex items-center justify-center gap-2 text-sm px-3 py-2.5 rounded-md bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
									>
										<span class="icon-[mdi--shield-check] text-base" />
										<span>Allow Camera</span>
									</button>
								</Match>
								<Match when={available()?.length === 0}>
									<div class="text-sm text-white/40 px-3 py-2">No cameras found</div>
								</Match>
								<Match when={available()}>
									{(devices) => (
										<>
											{devices().map((dev: MediaDeviceInfo) => (
												<button
													type="button"
													onClick={() => {
														selectDevice(dev.deviceId);
														if (props.compact) setShowMenu(false);
													}}
													class="flex items-center gap-2 text-left text-xs sm:text-sm px-3 py-2 rounded-md hover:bg-white/10 transition-colors cursor-pointer"
													classList={{
														"bg-white/10": active(dev.deviceId),
													}}
												>
													<span
														class="text-base shrink-0"
														classList={{
															"icon-[mdi--check]": active(dev.deviceId),
															"icon-[mdi--loading] animate-spin":
																state() === "pending" &&
																requested(dev.deviceId) &&
																!active(dev.deviceId),
														}}
														style={{
															color:
																active(dev.deviceId) || requested(dev.deviceId)
																	? "hsl(var(--link-hue) 60% 60%)"
																	: "transparent",
														}}
													/>
													<span class="truncate">{dev.label || `Camera ${dev.deviceId.slice(0, 8)}`}</span>
												</button>
											))}
										</>
									)}
								</Match>
							</Switch>
						</div>
					</div>
				</div>
			</Show>
		</div>
	);
}

function Screen(props: { local: Local; room: Room }): JSX.Element {
	const toggle = () => {
		props.local.core.screen.enabled.update((prev: boolean) => !prev);
	};
	const media = solid(props.local.screen.out.source);

	// Check if getDisplayMedia is supported
	const supportsScreenShare = "mediaDevices" in navigator && "getDisplayMedia" in navigator.mediaDevices;

	return (
		<Show when={supportsScreenShare}>
			<Tooltip content={media() ? "Disable screen sharing" : "Enable screen sharing"} position="top">
				<button
					type="button"
					onClick={toggle}
					class="relative border hover:bg-gray-700 transition-all cursor-pointer p-2 pointer-events-auto backdrop-blur-sm bg-transparent rounded"
					role="switch"
					aria-checked={!!media()}
					aria-label="Toggle screen sharing"
					classList={{
						"border-white": !!media(),
						"border-transparent": !media(),
					}}
				>
					<span class={media() ? "icon-[mdi--monitor-screenshot]" : "icon-[mdi--monitor-off]"} />
				</button>
			</Tooltip>
		</Show>
	);
}

// Renders a volume meter in the background of an element.
function Visualize(props: { audio: { root: Getter<AudioNode | undefined> } }): JSX.Element {
	const [power, setPower] = createSignal<number | undefined>(undefined);

	const top = createMemo(() => {
		return `${Math.round(Math.max(0, 100 - (power() ?? 0) * 100))}%`;
	});

	const color = createMemo(() => {
		const p = power();
		if (!p) return "transparent";
		const hue = 180 + p * 120;
		const alpha = 0.3 + p * 0.4;
		return `hsla(${hue}, 80%, 40%, ${alpha})`;
	});

	const root = solid(props.audio.root);

	createEffect(() => {
		const node = root();
		if (!node) return;

		const analyzer = new AnalyserNode(node.context, {
			fftSize: 1024,
		});
		const data = new Uint8Array(analyzer.frequencyBinCount); // half of fftSize

		node.connect(analyzer);
		onCleanup(() => detach(node, analyzer));

		let animation: number | undefined;
		let smoothed = 0;

		const tick = () => {
			analyzer.getByteTimeDomainData(data);
			for (let i = 0; i < data.length; i++) data[i] = Math.abs(data[i] - 128);
			smoothed = level(smoothed, data);

			setPower(smoothed);
			animation = requestAnimationFrame(tick);
		};

		animation = requestAnimationFrame(tick);
		onCleanup(() => cancelAnimationFrame(animation ?? 0));
		onCleanup(() => setPower(undefined));
	});

	return (
		<div
			class="absolute bottom-0 left-0 w-full rounded"
			style={{
				top: top(),
				"background-color": color(),
			}}
		/>
	);
}

function Chat(props: { broadcast: HangLocalSource; room: Room }): JSX.Element {
	const [input, setInput] = createSignal<HTMLInputElement | undefined>(undefined);
	const [message, setMessage] = createSignal("");

	// Update typing status in preview
	createEffect(() => {
		const hasText = message().length > 0;
		props.room.local.core.typing.set(hasText);
	});

	const keydown = (e: KeyboardEvent) => {
		if (
			e.ctrlKey ||
			e.altKey ||
			e.metaKey ||
			["Tab", "Escape"].includes(e.key) ||
			document.activeElement instanceof HTMLInputElement ||
			document.activeElement instanceof HTMLTextAreaElement ||
			document.activeElement?.getAttribute("contenteditable") !== null ||
			e.key.length !== 1 || // Filters out keys like "ArrowLeft", "Escape", etc.
			e.key === " "
		)
			return;

		if (message().length !== 0) return;
		input()?.focus();

		// NOTE: The event will now be handled by the input field.
	};

	onMount(() => {
		window.addEventListener("keydown", keydown);
		onCleanup(() => window.removeEventListener("keydown", keydown));
	});

	createEffect(() => {
		const typing = message().length > 0;
		props.broadcast.chat.typing.active.set(typing);
	});

	const submit = (e: SubmitEvent) => {
		e.preventDefault();

		const m = message();
		if (!m) return;

		// Force it, so sending the same message twice replays it and restarts its expiry.
		props.broadcast.chat.message.latest.set(m, true);
		props.room.local.core.chatting.set(true);

		setMessage("");
	};

	return (
		<div class="flex items-center gap-2 flex-1 min-w-0 sm:min-w-48 relative">
			<form id="chat" onSubmit={submit} class="flex-1">
				<input
					type="text"
					autocomplete="off"
					placeholder="chat"
					ref={setInput}
					value={message()}
					onInput={(e) => setMessage(e.currentTarget.value)}
					aria-label="Chat message"
					tabIndex={0}
					class="w-full pointer-events-auto backdrop-blur-sm bg-transparent rounded py-2 px-2 outline-none text-center placeholder:text-center"
				/>
			</form>
		</div>
	);
}

function Volume(props: { compact?: boolean } = {}): JSX.Element {
	const [showSlider, setShowSlider] = createSignal(false);
	let buttonEl: HTMLButtonElement | undefined;
	let popoverEl: HTMLDivElement | undefined;

	onClickOutside(
		() => [buttonEl, popoverEl],
		() => {
			if (props.compact) setShowSlider(false);
		},
	);

	const toggle = () => {
		if (props.compact) {
			setShowSlider((prev) => !prev);
			return;
		}
		Settings.audio.enabled.update((prev) => !prev);
	};

	const enabled = solid(Settings.audio.enabled);
	const volume = solid(Settings.audio.volume);
	const opacity = Opacity(() => showSlider());

	if (props.compact) {
		return (
			<div class="relative pointer-events-auto">
				<button
					ref={buttonEl}
					type="button"
					onClick={toggle}
					aria-label={enabled() ? "Audio volume" : "Unmute audio"}
					title={enabled() ? "Audio volume" : "Audio muted"}
					class="hover:bg-gray-700 transition-all cursor-pointer p-1.5 backdrop-blur-sm bg-transparent rounded"
					classList={{ "text-red-500": !enabled() }}
				>
					<span class={!enabled() ? "icon-[mdi--volume-mute]" : "icon-[mdi--volume-high]"} />
				</button>
				<Show when={showSlider()}>
					<div
						ref={popoverEl}
						class="fixed right-16 top-1/2 -translate-y-1/2 z-[999] flex items-center gap-2 rounded-xl border border-white/20 bg-black/90 px-3 py-2 backdrop-blur-xl shadow-2xl"
					>
						<button
							type="button"
							onClick={() => Settings.audio.enabled.update((prev) => !prev)}
							aria-label={enabled() ? "Mute" : "Unmute"}
							class="p-1 text-white hover:text-sky-300 cursor-pointer"
							classList={{ "text-red-400": !enabled() }}
						>
							<span class={!enabled() ? "icon-[mdi--volume-mute]" : "icon-[mdi--volume-high]"} />
						</button>
						<input
							type="range"
							min={Speaker.VOLUME_RANGE.min}
							step={Speaker.VOLUME_RANGE.step}
							max={Speaker.VOLUME_RANGE.max}
							value={enabled() ? volume() : 0}
							onInput={(e) => {
								const next = Number(e.currentTarget.value);
								if (next > 0 && !enabled()) Settings.audio.enabled.set(true);
								Settings.audio.setVolume(next);
							}}
							aria-label="Output Volume"
							class="w-28 cursor-pointer accent-sky-400"
						/>
					</div>
				</Show>
			</div>
		);
	}

	return (
		<Tooltip content={enabled() ? "Disable audio" : "Enable audio"} position="top">
			<fieldset
				class="flex flex-col-reverse pointer-events-auto"
				aria-label="Volume controls"
				onMouseEnter={() => setShowSlider(true)}
				onMouseLeave={() => setShowSlider(false)}
				onFocusIn={() => setShowSlider(true)}
				onFocusOut={() => setShowSlider(false)}
			>
				<button
					type="button"
					onClick={toggle}
					role="switch"
					aria-checked={enabled()}
					aria-label="Toggle mute"
					class="hover:bg-gray-700 transition-all cursor-pointer p-2 backdrop-blur-sm bg-transparent rounded"
					classList={{ "text-red-500": !enabled() }}
				>
					<span class={!enabled() ? "icon-[mdi--volume-mute]" : "icon-[mdi--volume-high]"} />
				</button>
				<Show when={opacity() > 0}>
					<input
						type="range"
						min={Speaker.VOLUME_RANGE.min}
						step={Speaker.VOLUME_RANGE.step}
						max={Speaker.VOLUME_RANGE.max}
						value={enabled() ? volume() : 0}
						onInput={(e) => Settings.audio.setVolume(Number(e.currentTarget.value))}
						class="cursor-pointer backdrop-blur-sm bg-transparent rounded py-1 px-2 outline-none"
						aria-label="Output Volume"
						style={{
							"writing-mode": "vertical-rl",
							direction: "rtl",
							opacity: opacity(),
						}}
					/>
				</Show>
			</fieldset>
		</Tooltip>
	);
}

// Temporarily disabled - Caption generation disabled
// function ClosedCaptions(): JSX.Element {
// 	const toggle = () => {
// 		Settings.renderCaptions.update((prev) => !prev);
// 	};

// 	const enabled = solid(Settings.renderCaptions);

// 	return (
// 		<Tooltip content={enabled() ? "Disable closed captions" : "Enable closed captions"} position="top">
// 			<button
// 				type="button"
// 				onClick={toggle}
// 				role="switch"
// 				aria-checked={enabled()}
// 				aria-label="Toggle closed captions"
// 				class="hover:bg-gray-700 transition-all cursor-pointer p-2 pointer-events-auto backdrop-blur-sm bg-transparent rounded"
// 			>
// 				{enabled() ? <IconClosedCaption /> : <IconClosedCaptionDisabled />}
// 			</button>
// 		</Tooltip>
// 	);
// }

// Toggles the MoQ telemetry overlay: live tracks, renditions, simulcast switches, and the connection's PROBE.
function Inspect(): JSX.Element {
	const enabled = solid(Settings.debug.tracks);
	// Phones keep only the icon so the expanded toolbar fits.
	const mobile = isMobile();
	return (
		<Tooltip
			content={enabled() ? "Hide MoQ telemetry" : "Show live MoQ tracks and simulcast switches"}
			position="top"
		>
			<button
				type="button"
				role="switch"
				aria-checked={enabled()}
				aria-label="Inspect MoQ"
				onClick={() => Settings.debug.tracks.update((prev) => !prev)}
				class="flex items-center gap-2 border hover:bg-gray-700 transition-all cursor-pointer p-2 pointer-events-auto backdrop-blur-sm bg-transparent rounded text-base"
				classList={{
					"border-link-hue text-link-hue": enabled(),
					"border-white/30": !enabled(),
				}}
			>
				<span class="icon-[mdi--magnify-scan] text-xl" />
				<span class={mobile() ? "sr-only" : undefined}>Inspect MoQ</span>
			</button>
		</Tooltip>
	);
}

function Advanced(): JSX.Element {
	const [showSettings, setShowSettings] = createSignal(false);
	const [button, setButton] = createSignal<HTMLButtonElement | undefined>(undefined);
	const [modal, setModal] = createSignal<HTMLDivElement | undefined>(undefined);

	// Reposition on show
	const toggle = () => {
		setShowSettings((prev) => !prev);
	};

	// Hide if clicked outside
	onClickOutside(
		() => [button(), modal()],
		() => setShowSettings(false),
	);

	return (
		<>
			<Tooltip content="Settings" position="top">
				<button
					type="button"
					onClick={toggle}
					ref={setButton}
					aria-label="Settings"
					aria-expanded={showSettings()}
					aria-haspopup="dialog"
					class="hover:bg-gray-700 transition-all cursor-pointer p-2 pointer-events-auto backdrop-blur-sm bg-transparent rounded"
				>
					<span class="icon-[mdi--cog]" />
				</button>
			</Tooltip>

			<Show when={showSettings()}>
				<div
					ref={setModal}
					class="fixed z-[999] right-16 sm:right-4 bottom-16 max-w-[calc(100vw-5rem)] pointer-events-auto"
				>
					<div class="bg-black/90 backdrop-blur-xl rounded-xl border border-white/20 shadow-2xl p-5">
						<Modal />
					</div>
				</div>
			</Show>
		</>
	);
}

/** Fit-All vs Scroll grid layout toggle button (works identically on mobile & desktop web). */
function FitAllButton(props: { space: Space }): JSX.Element {
	const fitAll = solid(props.space.fitAll);

	return (
		<Tooltip
			content={fitAll() ? "Fit all on screen (ON) — click to switch to scroll view" : "Fit all users on one screen (no scroll)"}
			position="top"
		>
			<button
				type="button"
				data-live-fit-toggle="true"
				aria-pressed={fitAll()}
				onClick={() => props.space.toggleFitAll()}
				aria-label={fitAll() ? "Switch to scroll layout" : "Fit all users on screen"}
				class="flex items-center justify-center border transition-all cursor-pointer p-2 pointer-events-auto backdrop-blur-sm rounded"
				classList={{
					"border-sky-400/70 bg-sky-500/25 text-sky-200 hover:bg-sky-500/35": fitAll(),
					"border-transparent bg-transparent text-white/85 hover:bg-gray-700": !fitAll(),
				}}
			>
				<svg
					viewBox="0 0 16 16"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linecap="round"
					stroke-linejoin="round"
					class="h-5 w-5"
					aria-hidden="true"
				>
					<rect x="2" y="2" width="5" height="5" rx="1" />
					<rect x="9" y="2" width="5" height="5" rx="1" />
					<rect x="2" y="9" width="5" height="5" rx="1" />
					<rect x="9" y="9" width="5" height="5" rx="1" />
				</svg>
			</button>
		</Tooltip>
	);
}

/** Subtle vertical scrollbar indicator shown in Scroll mode when participants overflow the screen. */
function ScrollTrack(props: { space: Space; mobile: Accessor<boolean> }): JSX.Element {
	const fitAll = solid(props.space.fitAll);
	const scrollY = solid(props.space.scrollY);
	const maxScrollY = solid(props.space.maxScrollY);

	const visible = () => !fitAll() && maxScrollY() > 0;
	const thumbStyle = () => {
		const max = Math.max(1, maxScrollY());
		const ratio = Math.min(1, Math.max(0, scrollY() / max));
		const viewH = Math.max(200, window.innerHeight);
		const thumbPct = Math.max(14, Math.min(70, (viewH / (viewH + max)) * 100));
		const topPct = ratio * (100 - thumbPct);
		return {
			height: `${thumbPct}%`,
			top: `${topPct}%`,
		};
	};

	return (
		<Show when={visible()}>
			<div
				aria-hidden="true"
				class="pointer-events-none fixed top-6 bottom-20 z-[11] w-1 rounded-full bg-white/10"
				classList={{
					"right-[58px]": props.mobile(),
					"right-2": !props.mobile(),
				}}
			>
				<div class="absolute inset-x-0 rounded-full bg-white/40 transition-all duration-75" style={thumbStyle()} />
			</div>
		</Show>
	);
}

function Fullscreen(props: { canvas: Canvas }): JSX.Element {
	const toggle = () => props.canvas.toggleFullscreen();

	const [isFullscreen, setIsFullscreen] = createSignal(false);

	onMount(() => {
		const checkFullscreen = () => {
			setIsFullscreen(!!document.fullscreenElement);
		};
		checkFullscreen();
		document.addEventListener("fullscreenchange", checkFullscreen);
		onCleanup(() => document.removeEventListener("fullscreenchange", checkFullscreen));
	});

	return (
		<Tooltip content={isFullscreen() ? "Exit fullscreen" : "Enter fullscreen"} position="top">
			<button
				type="button"
				onClick={toggle}
				aria-label="Toggle fullscreen"
				class="hover:bg-gray-700 transition-all cursor-pointer p-2 pointer-events-auto backdrop-blur-sm bg-transparent rounded"
			>
				<span class="icon-[mdi--fullscreen]" />
			</button>
		</Tooltip>
	);
}

// A function that transitions between 0 and 1 based on the input function.
function Opacity(fn: () => boolean): Accessor<number> {
	let animation: number | undefined;

	const [opacity, setOpacity] = createSignal(0);

	const updateOpacity = () => {
		if (fn()) {
			setOpacity((prev) => Math.min(1, prev + 0.1));
		} else {
			setOpacity((prev) => Math.max(0, prev - 0.025));
		}

		// Only animate if we're not at 0 or 1.
		if (opacity() !== 0 && opacity() !== 1) {
			animation = requestAnimationFrame(updateOpacity);
		} else {
			animation = undefined;
		}
	};

	// Request an animation frame when the function changes.
	createEffect(() => {
		fn();
		if (animation) {
			cancelAnimationFrame(animation);
		}
		animation = requestAnimationFrame(updateOpacity);
	});

	onCleanup(() => {
		if (animation) {
			cancelAnimationFrame(animation);
		}
	});

	return opacity;
}

/** Copies the shareable Team ID live link (`/team/<teamId>`) to the clipboard. */
function ShareTeamLinkButton(props: { name: string; mode: LiveMode }): JSX.Element {
	const [copied, setCopied] = createSignal(false);
	const copy = async () => {
		const slug = props.name.replace(/^team-/, "");
		const path = props.mode === "team" ? `/team/${encodeURIComponent(slug)}` : `/uma/${encodeURIComponent(slug)}`;
		const url = `${window.location.origin}${path}`;
		try {
			await navigator.clipboard.writeText(url);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 2000);
		} catch {
			// Clipboard API may be blocked in unprivileged contexts.
		}
	};
	return (
		<Tooltip content={copied() ? "Link copied!" : "Copy team live link"} position="top">
			<button
				type="button"
				onClick={() => void copy()}
				aria-label="Copy live share link"
				class="flex items-center gap-1.5 border border-white/30 hover:bg-gray-700 transition-all cursor-pointer p-2 pointer-events-auto backdrop-blur-sm bg-transparent rounded text-sm"
			>
				<span class={copied() ? "icon-[mdi--check] text-emerald-400 text-lg" : "icon-[mdi--link-variant] text-lg"} />
				<span class="hidden sm:inline">{copied() ? "Copied" : "Share"}</span>
			</button>
		</Tooltip>
	);
}

/** Records the live WebGL2 spatial room + all participants' audio and decodes it for Uma memory. */
function RecordAndDecodeButton(props: {
	name: string;
	mode: LiveMode;
	room: Room;
	canvas: Canvas;
	compact?: boolean;
}): JSX.Element {
	const [recState, setRecState] = createSignal<RecorderState>("idle");
	const [elapsedMs, setElapsedMs] = createSignal(0);
	const [decodeStatus, setDecodeStatus] = createSignal("");

	const recorder = new MeetingRecorder({
		canvas: props.canvas.element,
		roomId: props.name,
		mode: props.mode,
		onStateChange: (state, elapsed) => {
			setRecState(state);
			setElapsedMs(elapsed);
		},
	});
	onCleanup(() => recorder.close());

	// Keep every active tile's WebAudio root attached into the recording mix.
	const tiles = solid(props.room.space.ordered);
	createEffect(() => {
		for (const tile of tiles()) {
			const root = tile.source.audio.root.peek();
			const label = tile.source.user.name.peek() || tile.path;
			if (root) {
				recorder.addAudioNode(tile.path, label, root);
			}
		}
	});

	const inmemOrigin = () =>
		new URLSearchParams(window.location.search).get("inmem") || "http://127.0.0.1:18789";

	const toggleRecord = async () => {
		if (recState() === "idle") {
			setDecodeStatus("");
			recorder.start();
			return;
		}
		if (recState() === "recording" || recState() === "paused") {
			const result = await recorder.stop();
			if (!result) return;
			downloadRecording(result);
			window.parent?.postMessage(
				{
					type: "watchman-live:recording-ready",
					roomId: result.roomId,
					mode: result.mode,
					filename: result.filename,
					durationMs: result.durationMs,
					speakers: result.speakers,
				},
				"*",
			);
			try {
				const report = await decodeAndIngestMeetingForUma({
					blob: result.blob,
					roomId: result.roomId,
					mode: result.mode,
					recordedAt: result.startedAt,
					durationMs: result.durationMs,
					speakers: result.speakers,
					inmemOrigin: inmemOrigin(),
					onProgress: (step) => setDecodeStatus(step),
				});
				window.parent?.postMessage({ type: "watchman-live:uma-decoded", report }, "*");
				window.setTimeout(() => setDecodeStatus(""), 4500);
			} catch (err) {
				setDecodeStatus(err instanceof Error ? err.message : "Uma decode skipped");
				window.setTimeout(() => setDecodeStatus(""), 4000);
			}
		}
	};

	const active = () => recState() === "recording" || recState() === "paused";

	return (
		<Tooltip
			content={
				decodeStatus() ||
				(active() ? "Stop recording, save & decode for Uma" : "Record meeting & decode audio for Uma")
			}
			position="top"
		>
			<button
				type="button"
				onClick={() => void toggleRecord()}
				aria-label={active() ? "Stop recording" : "Start meeting recording"}
				class="flex items-center gap-2 border hover:bg-gray-700 transition-all cursor-pointer p-2 pointer-events-auto backdrop-blur-sm bg-transparent rounded text-sm"
				classList={{
					"border-red-500 text-red-400 bg-red-500/15": active(),
					"border-white/30": !active(),
				}}
			>
				<span
					class={
						active()
							? "icon-[mdi--stop-circle] text-red-400 text-lg animate-pulse"
							: "icon-[mdi--record-circle-outline] text-red-400 text-lg"
					}
				/>
				<Show when={!props.compact}>
					<span>{active() ? `REC ${formatRecordingDuration(elapsedMs())}` : decodeStatus() ? "Decoding…" : "Rec"}</span>
				</Show>
			</button>
		</Tooltip>
	);
}
