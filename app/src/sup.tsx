import * as Moq from "@moq/net";
import { Signal } from "@moq/signals";
import { createEffect, createSelector, createSignal, Match, onCleanup, Show, Switch } from "solid-js";
import type { JSX } from "solid-js/jsx-runtime";
import * as Api from "./api";
import { Badge } from "./components/badge";
import Gradient from "./components/gradient";
import Profile from "./components/profile";
import { Controls } from "./controls";
import { Join, type State } from "./join";
import AppLayout from "./layout/app";
import WebLayout from "./layout/web";
import { PreviewRoom } from "./preview";
import { Room } from "./room";
import type { Canvas } from "./room/canvas";
import { Local } from "./room/local";
import type { LiveMode } from "./room/recorder";
import { drawUmaBlobFrame, type UmaLiveState } from "./room/umaTile";
import { solid } from "./util/solid";

import "@moq/watch/support/element";
import "@moq/publish/support/element";
import { Sound } from "./room/sound";
import Settings from "./settings";

// The room page: a preview before joining, then the canvas and controls.
export function Sup(props: { canvas: Canvas; room: string; mode?: LiveMode }): JSX.Element {
	const mode = (): LiveMode => props.mode ?? "team";
	if (!props.canvas.supported) return <WebGLUnsupported />;

	// Renewed tokens reach the live session over AUTH on moq-lite 07, and otherwise the next dial.
	const tokens = new Signal<readonly string[]>([]);
	const connection = new Moq.Connection({ enabled: true, tokens });
	onCleanup(() => connection.close());

	const sound = new Sound({ enabled: Settings.audio.enabled });
	onCleanup(() => sound.close());

	// Create the local broadcasts (camera and screen)
	const local = new Local({ connection });
	onCleanup(() => local.close());

	// Leave the room when the component is unmounted for whatever reason
	onCleanup(() => Local.join.set(false));

	// Support auto-join when embedded inside Watchman Desktop or Mobile PWA.
	if (new URLSearchParams(window.location.search).get("autojoin") === "1") {
		Local.join.set(true);
	}

	const join = new Join({ connection, tokens, identity: local.identity });
	onCleanup(() => join.close());
	const [attempt, setAttempt] = createSignal(0);
	const [roomPassword, setRoomPassword] = createSignal("");

	// Rejoin whenever the room changes, abandoning any request still in flight.
	createEffect(() => {
		attempt();
		const room = props.room;
		const password = roomPassword();
		const abort = new AbortController();
		onCleanup(() => abort.abort());

		// Every renewal names the same identity, as this tab's secret derives it.
		join.start(() => Api.join(room, abort.signal, password || undefined), abort.signal);
	});

	const state = solid(join.state);
	// Create sets `Local.join` before the grant, so the room opens only once one is held.
	const publish = solid(local.camera.enabled);

	return (
		<Show
			when={publish() && state().kind === "granted"}
			fallback={
				<Preview
					room={props.room}
					local={local}
					sound={sound}
					connection={connection}
					state={state()}
					submitPassword={(pwd) => {
						setRoomPassword(pwd);
						setAttempt((n) => n + 1);
					}}
					retry={() => setAttempt((n) => n + 1)}
				/>
			}
		>
			<App connection={connection} canvas={props.canvas} room={props.room} mode={mode()} sound={sound} local={local} />
		</Show>
	);
}

function WebGLUnsupported(): JSX.Element {
	return (
		<WebLayout>
			<h1 class="text-2xl font-bold mb-4">WebGL2 is required</h1>
			<p class="mb-4">This room needs WebGL2 to render video, but it is unavailable in your browser.</p>
			<p>Use a browser with WebGL2 enabled and reload the page.</p>
		</WebLayout>
	);
}

/** Draggable Uma reactive icon/blob tile rendered in Uma live mode with the same spatial style. */
function UmaSpatialTile(): JSX.Element {
	let canvasEl: HTMLCanvasElement | undefined;
	const [umaState, setUmaState] = createSignal<UmaLiveState>("idle");
	const [audioLevel, setAudioLevel] = createSignal(0.15);
	const [pos, setPos] = createSignal({ x: 32, y: 32 });
	let dragging = false;
	let dragOffset = { x: 0, y: 0 };

	const onMessage = (event: MessageEvent) => {
		const data = event.data as { type?: string; state?: UmaLiveState; level?: number } | null;
		if (!data || data.type !== "watchman-live:uma-state") return;
		if (data.state) setUmaState(data.state);
		if (typeof data.level === "number") setAudioLevel(data.level);
	};
	window.addEventListener("message", onMessage);
	onCleanup(() => window.removeEventListener("message", onMessage));

	let raf = 0;
	const start = performance.now();
	const tick = (now: number) => {
		const ctx = canvasEl?.getContext("2d");
		if (ctx && canvasEl) {
			drawUmaBlobFrame({
				ctx,
				width: canvasEl.width,
				height: canvasEl.height,
				timeSec: (now - start) / 1000,
				audioLevel: audioLevel(),
				state: umaState(),
			});
		}
		raf = requestAnimationFrame(tick);
	};
	raf = requestAnimationFrame(tick);
	onCleanup(() => cancelAnimationFrame(raf));

	return (
		<div
			class="fixed z-[9] rounded-2xl overflow-hidden border-2 border-orange-400/50 shadow-2xl cursor-grab active:cursor-grabbing select-none"
			style={{
				left: `${pos().x}px`,
				top: `${pos().y}px`,
				width: "240px",
				height: "240px",
				"box-shadow": "0 0 32px rgba(224, 115, 74, 0.35)",
			}}
			onPointerDown={(e) => {
				dragging = true;
				dragOffset = { x: e.clientX - pos().x, y: e.clientY - pos().y };
				(e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
			}}
			onPointerMove={(e) => {
				if (!dragging) return;
				setPos({ x: e.clientX - dragOffset.x, y: e.clientY - dragOffset.y });
			}}
			onPointerUp={() => {
				dragging = false;
			}}
		>
			<canvas ref={canvasEl} width={480} height={480} class="w-full h-full block" />
		</div>
	);
}

function App(props: {
	connection: Moq.Connection;
	canvas: Canvas;
	sound: Sound;
	room: string;
	mode: LiveMode;
	local: Local;
}): JSX.Element {
	const room = new Room({
		// name: props.room,
		canvas: props.canvas,
		local: props.local,
		sound: props.sound,
		connection: props.connection,
	});
	onCleanup(() => room.close());

	// A swipe or pinch on the joined room's background must not reach the browser, where pull-to-refresh or page zoom
	// would drop or disrupt the call. Before joining, the same fixed canvas shows in the page margins and must scroll.
	const element = props.canvas.element;
	element.classList.add("touch-none");
	onCleanup(() => element.classList.remove("touch-none"));

	// Badge how many others are here, counting each participant once however many tiles they share.
	const participants = solid(room.presence.count);
	const badge = new Badge();
	createEffect(() => badge.set(participants()));

	// Clear badge when leaving the room
	onCleanup(() => badge.close());

	// Live room audio moderation policy (mute_on_join, hard_mute, host speak approval).
	const [policy, setPolicy] = createSignal<Api.RoomPolicySnapshot | null>(null);
	const [policyNotice, setPolicyNotice] = createSignal<string | null>(null);
	let appliedInitialMuteOnJoin = false;
	let wasHardLocked = false;
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;

	const showNotice = (msg: string) => {
		setPolicyNotice(msg);
		if (noticeTimer) clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => setPolicyNotice(null), 4500);
	};
	onCleanup(() => {
		if (noticeTimer) clearTimeout(noticeTimer);
	});

	const applyPolicy = (next: Api.RoomPolicySnapshot | null) => {
		if (!next) return;
		setPolicy(next);
		if (next.audioMode === "mute_on_join" && !appliedInitialMuteOnJoin) {
			appliedInitialMuteOnJoin = true;
			props.local.core.microphone.enabled.set(false);
			showNotice("Muted on join — click Mic anytime to speak");
		}
		const hardLocked = next.audioMode === "hard_mute" && !next.canUnmute;
		if (hardLocked) {
			props.local.core.microphone.enabled.set(false);
			if (!wasHardLocked) {
				showNotice("Host enabled Hard Mute — tap Request to Speak to unmute");
			}
		} else if (wasHardLocked && next.audioMode === "hard_mute" && next.canUnmute) {
			showNotice("Host approved your mic — you can unmute to speak now");
		}
		wasHardLocked = hardLocked;
	};

	const pollPolicy = () => {
		const id = props.local.identity.peek();
		void Api.fetchRoomPolicy(props.room, id && id !== "pending" ? id : undefined)
			.then(applyPolicy)
			.catch(() => undefined);
	};
	pollPolicy();
	const policyInterval = setInterval(pollPolicy, 2500);
	onCleanup(() => clearInterval(policyInterval));

	const toggleSpeakRequest = async () => {
		const current = policy();
		const cancel = Boolean(current?.speakRequested);
		const guestName = Settings.account.name.peek() || "Guest";
		const updated = await Api.requestToSpeak(props.room, guestName, cancel).catch(() => null);
		if (updated) {
			applyPolicy(updated);
			showNotice(cancel ? "Speak request cancelled" : "Request sent — waiting for host to unmute you");
		}
	};

	const showLocalUmaOverlay =
		props.mode === "uma" && new URLSearchParams(window.location.search).get("localuma") === "1";

	return (
		<AppLayout connection={room.connection}>
			<Show when={showLocalUmaOverlay}>
				<UmaSpatialTile />
			</Show>
			<Show when={policyNotice()}>
				{(msg) => (
					<div class="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-5rem)] rounded-xl border border-white/15 bg-black/80 px-4 py-2 text-center text-sm text-white backdrop-blur-md shadow-xl">
						{msg()}
					</div>
				)}
			</Show>
			<Controls
				name={props.room}
				mode={props.mode}
				room={room}
				local={props.local}
				canvas={props.canvas}
				policy={policy}
				onToggleSpeakRequest={() => void toggleSpeakRequest()}
			/>
		</AppLayout>
	);
}

function Preview(props: {
	room: string;
	local: Local;
	sound: Sound;
	connection: Moq.Connection;
	state: State;
	submitPassword: (pwd: string) => void;
	retry: () => void;
}): JSX.Element {
	const status = createSelector(solid(props.connection.status));
	const [pwdInput, setPwdInput] = createSignal("");
	const passwordError = () =>
		props.state.kind === "failed" && props.state.error instanceof Api.JoinPasswordError
			? props.state.error
			: undefined;
	// A terminal error may carry no message, as a WebTransport session dropped during setup can.
	const error = () =>
		props.state.kind === "failed" && !passwordError()
			? props.state.error.message || "the connection failed"
			: undefined;
	const ready = () => props.state.kind === "failed" || (props.state.kind === "granted" && status("connected"));

	const handleUnlock = (e: Event) => {
		e.preventDefault();
		const clean = pwdInput().trim();
		if (!clean) return;
		props.submitPassword(clean);
	};

	return (
		<WebLayout>
			<div class="font-semibold mb-6 text-center text-gray-400">
				{passwordError() ? "Private Meeting · Password Required" : "ready to join?"}
			</div>

			<moq-watch-support class="text-2xl" prop:show="warning" />
			<moq-publish-support class="text-2xl" prop:show="warning" />

			<Show
				when={!passwordError()}
				fallback={
					<form
						onSubmit={handleUnlock}
						class="mx-auto mb-10 flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-white/15 bg-white/[0.04] p-5 backdrop-blur-md"
					>
						<div class="flex items-center gap-2 text-sm font-medium text-white/90">
							<span class="icon-[mdi--lock-outline] text-amber-400 text-lg" />
							<span>Enter the meeting password from the host</span>
						</div>
						<input
							type="password"
							value={pwdInput()}
							onInput={(e) => setPwdInput(e.currentTarget.value)}
							placeholder="Meeting password"
							aria-label="Meeting password"
							class="w-full rounded-xl border border-white/15 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder:text-white/40 outline-none focus:border-blue-400/70"
							autofocus
						/>
						<Show when={passwordError()?.code === "invalid_password"}>
							<div role="alert" class="text-xs text-red-400">
								Incorrect password — please check with the host and try again.
							</div>
						</Show>
						<button
							type="submit"
							class="w-full rounded-xl px-5 py-3 text-base font-medium text-white transition-all hover:opacity-95 cursor-pointer"
							style={{ background: Gradient() }}
						>
							<span class="icon-[mdi--lock-open-outline] inline mr-2" />
							Unlock &amp; Continue
						</button>
					</form>
				}
			>
				{/* Join Button */}
				<div class="mb-12 flex justify-center">
					<button
						type="button"
						class="min-w-64 px-6 py-4 text-white rounded-xl font-medium transition-all transform hover:scale-105 cursor-pointer text-lg"
						classList={{
							"opacity-50 cursor-not-allowed": !ready(),
						}}
						disabled={!ready()}
						onClick={() => (error() ? props.retry() : Local.join.set(true))}
						style={{
							background: Gradient(),
							"text-shadow": "0 0 2px rgba(0, 0, 0, 0.8)",
						}}
					>
						<span class={`${error() ? "icon-[mdi--refresh]" : "icon-[mdi--play]"} inline mr-2`} />
						<Switch fallback="Join">
							<Match when={error()}>Retry</Match>
							<Match when={props.state.kind === "pending" || status("connecting")}>Connecting...</Match>
							<Match when={status("disconnected")}>Disconnected</Match>
						</Switch>
					</button>
				</div>
				<Show when={error()}>
					{(error) => (
						<div role="alert" class="-mt-8 mb-12 text-center text-red-400">
							Couldn't join this meeting: {error()}
						</div>
					)}
				</Show>
			</Show>

			{/* Two Column Layout */}
			<div class="flex flex-wrap gap-6 mb-8 items-start">
				{/* Left Column: Participants List */}
				<div class="flex-1 min-w-[300px] grow space-y-6">
					<PreviewRoom connection={props.connection} />
				</div>

				{/* Right Column: Avatar/Name Preview */}
				<div class="flex-1 min-w-[300px] grow space-y-6">
					<Show when={status("connected")} fallback={<div class="text-center text-gray-400">Loading...</div>}>
						<div class="rounded-2xl border border-gray-800 p-6">
							<Profile local={props.local} sound={props.sound} />
						</div>
					</Show>
				</div>
			</div>
		</WebLayout>
	);
}
