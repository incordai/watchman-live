// Copyright (c) 2026-2027 Incord Ai.
// https://incord.ai
//
// SPDX-License-Identifier: MIT OR Apache-2.0

/**
 * Watchman Live — Uma Meeting Audio Decoder & Memory Ingestion Engine.
 *
 * Decodes recorded WebM/audio meetings (or live speaker audio) into 16 kHz
 * mono 16-bit PCM WAV slices, transcribes each slice through the local Incord
 * Memory engine (`POST /v1/speech`), extracts topics, action items, decisions,
 * and lessons, and ingests the structured meeting record directly into Uma's
 * topic-indexed Agent DNA & AI Knowledge Base.
 */

import type { LiveMode } from "./recorder";

export const UMA_DECODE_SAMPLE_RATE = 16_000;
const DEFAULT_CHUNK_SECONDS = 25;

export interface TranscriptSegment {
	startSec: number;
	endSec: number;
	speaker: string;
	text: string;
}

export interface DecodedMeetingReport {
	id: string;
	roomId: string;
	mode: LiveMode;
	recordedAt: number;
	durationMs: number;
	speakers: string[];
	topics: string[];
	actionItems: string[];
	decisions: string[];
	segments: TranscriptSegment[];
	transcript: string;
	summary: string;
}

/** Linearly resamples mono float PCM samples from `inputRate` to `targetRate` (16 kHz). */
export function resampleMonoPcm(
	samples: Float32Array,
	inputRate: number,
	targetRate: number = UMA_DECODE_SAMPLE_RATE,
): Float32Array {
	if (!samples.length || inputRate <= 0 || inputRate === targetRate) {
		return samples;
	}
	const ratio = inputRate / targetRate;
	const outLength = Math.max(1, Math.round(samples.length / ratio));
	const out = new Float32Array(outLength);
	for (let i = 0; i < outLength; i++) {
		const pos = i * ratio;
		const i0 = Math.floor(pos);
		const i1 = Math.min(samples.length - 1, i0 + 1);
		const frac = pos - i0;
		out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
	}
	return out;
}

/** Encodes mono float32 PCM samples (`-1..1`) into a 16-bit PCM RIFF/WAV buffer. */
export function encodeWav16BitMono(
	samples: Float32Array,
	sampleRate: number = UMA_DECODE_SAMPLE_RATE,
): ArrayBuffer {
	const bytesPerSample = 2;
	const dataBytes = samples.length * bytesPerSample;
	const buffer = new ArrayBuffer(44 + dataBytes);
	const view = new DataView(buffer);

	const writeAscii = (offset: number, value: string) => {
		for (let i = 0; i < value.length; i++) {
			view.setUint8(offset + i, value.charCodeAt(i));
		}
	};

	writeAscii(0, "RIFF");
	view.setUint32(4, 36 + dataBytes, true);
	writeAscii(8, "WAVE");
	writeAscii(12, "fmt ");
	view.setUint32(16, 16, true); // PCM chunk size
	view.setUint16(20, 1, true); // PCM format
	view.setUint16(22, 1, true); // Mono
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * bytesPerSample, true);
	view.setUint16(32, bytesPerSample, true);
	view.setUint16(34, 16, true); // 16-bit
	writeAscii(36, "data");
	view.setUint32(40, dataBytes, true);

	let offset = 44;
	for (let i = 0; i < samples.length; i++) {
		const clamped = Math.max(-1, Math.min(1, samples[i]));
		const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
		view.setInt16(offset, int16, true);
		offset += 2;
	}

	return buffer;
}

/** Mixes a multi-channel AudioBuffer down to mono Float32Array. */
export function mixAudioBufferToMono(audioBuffer: AudioBuffer): Float32Array {
	const channels = audioBuffer.numberOfChannels;
	const length = audioBuffer.length;
	if (channels <= 1) return audioBuffer.getChannelData(0);
	const mono = new Float32Array(length);
	const scale = 1 / channels;
	for (let ch = 0; ch < channels; ch++) {
		const data = audioBuffer.getChannelData(ch);
		for (let i = 0; i < length; i++) {
			mono[i] += data[i] * scale;
		}
	}
	return mono;
}

/**
 * Decodes a recorded `.webm`/audio Blob into 16 kHz mono WAV chunks ready for
 * local `inmem` speech-to-text transcription.
 */
export async function decodeRecordingBlobToWavChunks(
	blob: Blob,
	chunkSeconds: number = DEFAULT_CHUNK_SECONDS,
): Promise<Array<{ startSec: number; endSec: number; wav: Blob }>> {
	const raw = await blob.arrayBuffer();
	const ctx = new AudioContext();
	try {
		const decoded = await ctx.decodeAudioData(raw.slice(0));
		const mono = mixAudioBufferToMono(decoded);
		const pcm16k = resampleMonoPcm(mono, decoded.sampleRate, UMA_DECODE_SAMPLE_RATE);

		const chunkSamples = Math.max(UMA_DECODE_SAMPLE_RATE, Math.round(chunkSeconds * UMA_DECODE_SAMPLE_RATE));
		const chunks: Array<{ startSec: number; endSec: number; wav: Blob }> = [];

		for (let start = 0; start < pcm16k.length; start += chunkSamples) {
			const end = Math.min(pcm16k.length, start + chunkSamples);
			const slice = pcm16k.subarray(start, end);
			// Skip completely silent slices so we don't waste STT cycles.
			let peak = 0;
			for (let i = 0; i < slice.length; i++) {
				const abs = Math.abs(slice[i]);
				if (abs > peak) peak = abs;
			}
			if (peak < 0.002) continue;
			const wavBuf = encodeWav16BitMono(slice, UMA_DECODE_SAMPLE_RATE);
			chunks.push({
				startSec: Math.floor(start / UMA_DECODE_SAMPLE_RATE),
				endSec: Math.ceil(end / UMA_DECODE_SAMPLE_RATE),
				wav: new Blob([wavBuf], { type: "audio/wav" }),
			});
		}

		return chunks;
	} finally {
		await ctx.close().catch(() => undefined);
	}
}

/** Formats seconds as `[MM:SS]` for Uma's timestamped transcript. */
export function formatTimestamp(sec: number): string {
	const s = Math.max(0, Math.floor(sec));
	const m = Math.floor(s / 60);
	const rem = s % 60;
	return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

const ACTION_RE =
	/\b(?:todo|to do|action item|we need to|i will|i'll|let's|lets|remember to|follow up|make sure|assign|ship|fix|deploy|build|update|schedule)\b/i;
const DECISION_RE =
	/\b(?:decided|decision|agreed|we'll go with|finalized|approved|mistake|lesson|never do|always do|rule)\b/i;
const STOP_WORDS = new Set([
	"the", "and", "for", "that", "this", "with", "from", "have", "will", "your", "about",
	"they", "them", "there", "their", "what", "when", "where", "which", "would", "could",
	"should", "into", "just", "like", "then", "than", "also", "been", "being", "some",
	"more", "very", "here", "yeah", "okay", "sure", "right", "going", "need", "want",
]);

/** Extracts topics, action items, decisions, and a concise summary from meeting segments. */
export function buildDecodedMeetingReport(
	segments: TranscriptSegment[],
	meta: { roomId: string; mode: LiveMode; recordedAt: number; durationMs: number; speakers: string[] },
): DecodedMeetingReport {
	const cleaned = segments
		.map((s) => ({ ...s, text: s.text.trim() }))
		.filter((s) => s.text.length > 0);

	const transcript = cleaned
		.map((s) => `[${formatTimestamp(s.startSec)}] ${s.speaker}: ${s.text}`)
		.join("\n");

	const sentences = cleaned
		.flatMap((s) =>
			s.text
				.split(/(?<=[.!?])\s+|\n+/)
				.map((line) => line.trim())
				.filter((line) => line.length >= 8)
				.map((line) => `${s.speaker}: ${line}`),
		);

	const actionItems: string[] = [];
	const decisions: string[] = [];
	for (const line of sentences) {
		if (ACTION_RE.test(line) && actionItems.length < 10) actionItems.push(line);
		if (DECISION_RE.test(line) && decisions.length < 8) decisions.push(line);
	}

	// Derive top topic keywords from transcript frequency.
	const freq = new Map<string, number>();
	for (const seg of cleaned) {
		for (const token of seg.text.toLowerCase().match(/[a-z][a-z0-9_-]{3,}/g) ?? []) {
			if (STOP_WORDS.has(token)) continue;
			freq.set(token, (freq.get(token) ?? 0) + 1);
		}
	}
	const topics = [...freq.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, 6)
		.map(([word]) => word);

	const uniqueSpeakers = [...new Set([...meta.speakers, ...cleaned.map((s) => s.speaker)].filter(Boolean))];
	const mins = Math.max(1, Math.round(meta.durationMs / 60_000));
	const topicLine = topics.length ? `Topics: ${topics.join(", ")}.` : "General discussion.";
	const actionLine = actionItems.length ? ` ${actionItems.length} action item(s) captured.` : "";
	const summary = `${meta.mode === "team" ? "Team live meeting" : "Uma live session"} (${meta.roomId}, ~${mins}m, speakers: ${uniqueSpeakers.join(", ") || "local"}). ${topicLine}${actionLine}`;

	const slug = `${meta.mode}_${meta.roomId}_${meta.recordedAt}`
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, "_")
		.slice(0, 60);

	return {
		id: `uma_meeting_${slug}`,
		roomId: meta.roomId,
		mode: meta.mode,
		recordedAt: meta.recordedAt,
		durationMs: meta.durationMs,
		speakers: uniqueSpeakers,
		topics,
		actionItems,
		decisions,
		segments: cleaned,
		transcript,
		summary,
	};
}

/** Transcribes one 16 kHz mono WAV slice via the local Incord Memory engine (`POST /v1/speech`). */
export async function transcribeWavChunkWithInmem(
	wav: Blob,
	inmemOrigin: string,
	options?: { language?: string; prompt?: string },
): Promise<string> {
	const base = inmemOrigin.replace(/\/+$/, "");
	const form = new FormData();
	form.append("file", wav, "meeting-chunk.wav");
	if (options?.language) form.append("language", options.language);
	if (options?.prompt) form.append("prompt", options.prompt);

	const res = await fetch(`${base}/v1/speech`, {
		method: "POST",
		body: form,
	});
	if (!res.ok) {
		throw new Error(`Inmem STT failed (${res.status})`);
	}
	const body = (await res.json()) as { text?: string; transcript?: string };
	return (body.text ?? body.transcript ?? "").trim();
}

/**
 * Full post-recording pipeline for Uma:
 * 1. Decodes the recorded meeting Blob into 16 kHz mono WAV slices.
 * 2. Transcribes each slice via local `inmem` `/v1/speech`.
 * 3. Extracts topics, action items, decisions, and speaker transcript.
 * 4. Ingests the decoded meeting directly into Uma's Inmem AI KB & Agent DNA.
 */
export async function decodeAndIngestMeetingForUma(params: {
	blob: Blob;
	roomId: string;
	mode: LiveMode;
	recordedAt: number;
	durationMs: number;
	speakers: string[];
	inmemOrigin: string;
	existingSegments?: TranscriptSegment[];
	onProgress?: (step: string, percent: number) => void;
}): Promise<DecodedMeetingReport> {
	const {
		blob,
		roomId,
		mode,
		recordedAt,
		durationMs,
		speakers,
		inmemOrigin,
		existingSegments,
		onProgress,
	} = params;

	let segments: TranscriptSegment[] = [...(existingSegments ?? [])];

	if (segments.length === 0) {
		onProgress?.("Decoding meeting audio to 16 kHz PCM…", 15);
		const chunks = await decodeRecordingBlobToWavChunks(blob);
		const speakerLabel = speakers.length === 1 ? speakers[0] : mode === "uma" ? "Conversation" : "Team";
		for (let i = 0; i < chunks.length; i++) {
			const pct = 20 + Math.round(((i + 1) / Math.max(1, chunks.length)) * 55);
			onProgress?.(`Transcribing audio chunk ${i + 1}/${chunks.length}…`, pct);
			try {
				const text = await transcribeWavChunkWithInmem(chunks[i].wav, inmemOrigin);
				if (text) {
					segments.push({
						startSec: chunks[i].startSec,
						endSec: chunks[i].endSec,
						speaker: speakerLabel,
						text,
					});
				}
			} catch {
				// Keep going on partial chunk failure so we never lose the rest of the meeting.
			}
		}
	}

	onProgress?.("Indexing meeting topics & action items for Uma…", 85);
	const report = buildDecodedMeetingReport(segments, {
		roomId,
		mode,
		recordedAt,
		durationMs,
		speakers,
	});

	await ingestMeetingReportIntoInmem(report, inmemOrigin);
	onProgress?.("Meeting decoded & saved to Uma memory", 100);
	return report;
}

/** Persists a decoded meeting report into Inmem's AI KB + Agent DNA topic index. */
export async function ingestMeetingReportIntoInmem(
	report: DecodedMeetingReport,
	inmemOrigin: string,
): Promise<void> {
	const base = inmemOrigin.replace(/\/+$/, "");
	const primaryTopic = report.topics[0] ?? (report.mode === "team" ? `team_${report.roomId}` : "uma_live");
	const topicSlug = primaryTopic.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40) || "meeting";

	const fullContent = [
		`# ${report.mode === "team" ? "Team Live Meeting" : "Uma Live Session"} — ${report.roomId}`,
		`Date: ${new Date(report.recordedAt).toISOString()}`,
		`Speakers: ${report.speakers.join(", ") || "Local"}`,
		`Topics: ${report.topics.join(", ") || "general"}`,
		"",
		`## Summary`,
		report.summary,
		...(report.actionItems.length ? ["", "## Action Items", ...report.actionItems.map((a) => `- ${a}`)] : []),
		...(report.decisions.length ? ["", "## Decisions & Lessons", ...report.decisions.map((d) => `- ${d}`)] : []),
		...(report.transcript ? ["", "## Transcript", report.transcript] : []),
	].join("\n");

	// 1. Ingest into Inmem AI KB Tantivy search index so Uma can retrieve it by topic/speaker/keyword.
	await fetch(`${base}/v1/memory/dna/ai/kb/ingest`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			title: `${report.mode === "team" ? "Team Meeting" : "Uma Live"}: ${report.roomId}`,
			content: fullContent,
			category: `topic:${topicSlug}`,
			tags: ["meeting", report.mode, `room:${report.roomId}`, ...report.topics],
			source: `watchman-live:${report.id}`,
		}),
	}).catch(() => undefined);

	// 2. Refine Agent DNA with a topic-indexed meeting memory entry so proactive topic push surfaces it.
	await fetch(`${base}/v1/memory/dna/ai/refine`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			id: report.id,
			category: `topic:${topicSlug}`,
			key: `meeting_${report.roomId}`,
			value: `${report.summary}${report.actionItems.length ? ` Action items: ${report.actionItems.slice(0, 3).join("; ")}` : ""}`,
			confidence: 0.92,
		}),
	}).catch(() => undefined);
}
