import type { JSX } from "solid-js";
import CreateHang from "./components/create";
import Layout from "./layout/web";

const FEATURES = [
	{ icon: "icon-[mdi--video-outline]", text: "Instant low-latency live video, audio, and screen sharing." },
	{ icon: "icon-[mdi--cursor-move]", text: "Drag and zoom participant tiles on the spatial canvas." },
	{ icon: "icon-[mdi--headphones]", text: "Spatial audio pans voices to where each participant sits." },
	{ icon: "icon-[mdi--note-text-outline]", text: "Meetings hosted in Watchman sync with Uma live notes." },
];

export function About(): JSX.Element {
	return (
		<Layout>
			<div class="flex flex-col gap-8 max-w-2xl w-full mx-auto">
				<div class="flex flex-col gap-3">
					<h1 class="text-4xl sm:text-5xl font-bold leading-tight">
						Watchman Live by{" "}
						<a href="https://incord.ai" class="underline decoration-link-hue underline-offset-4">
							Incord AI
						</a>
					</h1>
					<p class="text-lg text-gray-300">
						Real-time spatial meetings for Watchman teams and guests — open a host invite link to join right from your browser.
					</p>
				</div>

				<section aria-label="Start or join a room" class="rounded-2xl border border-gray-800 p-6">
					<CreateHang />
				</section>

				<ul class="grid sm:grid-cols-2 gap-3 text-gray-300">
					{FEATURES.map((feature) => (
						<li class="flex items-start gap-3">
							<span class={`${feature.icon} text-xl text-link-hue shrink-0 mt-0.5`} />
							<span>{feature.text}</span>
						</li>
					))}
				</ul>
			</div>
		</Layout>
	);
}
