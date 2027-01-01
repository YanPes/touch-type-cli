import { type Rng, seededRng } from "./rng.ts";

/** What a key press should sound like. */
export type SoundKind = "key" | "space" | "error";

export const SAMPLE_RATE = 44_100;

/** Every rendered clip, by kind. Several per kind so repeated keys do not sound copied. */
export type SoundBank = Record<SoundKind, Float32Array[]>;

interface Partial {
	freq: number;
	gain: number;
	/** Time constant of the exponential decay, in seconds. */
	decay: number;
}

const TAU = 2 * Math.PI;
const FADE_OUT_S = 0.01;

const jitter = (rng: Rng, amount: number) => 1 + (rng() * 2 - 1) * amount;

function render(
	seconds: number,
	peak: number,
	sampleAt: (t: number) => number,
): Float32Array {
	const out = new Float32Array(Math.round(seconds * SAMPLE_RATE));
	let max = 0;
	for (let i = 0; i < out.length; i++) {
		const t = i / SAMPLE_RATE;
		const value = sampleAt(t) * Math.min(1, (seconds - t) / FADE_OUT_S);
		out[i] = value;
		max = Math.max(max, Math.abs(value));
	}
	return out.map((v) => (v / max) * peak);
}

/**
 * A "thock": a few low, quickly damped resonances (the case) under a short,
 * heavily low-passed noise burst (the keycap bottoming out). Keeping energy out
 * of the highs is what makes it creamy rather than clicky.
 */
function thock(rng: Rng, pitch: number, peak: number): Float32Array {
	const partials: Partial[] = [
		{ freq: 205, gain: 1, decay: 0.022 },
		{ freq: 430, gain: 0.95, decay: 0.014 },
		{ freq: 940, gain: 0.45, decay: 0.006 },
	].map((p) => ({
		freq: p.freq * pitch * jitter(rng, 0.03),
		gain: p.gain * jitter(rng, 0.2),
		decay: p.decay * jitter(rng, 0.15),
	}));
	const cutoff = 1 - Math.exp((-TAU * 1_300 * pitch) / SAMPLE_RATE);
	let low1 = 0;
	let low2 = 0;
	return render(0.12, peak * jitter(rng, 0.12), (t) => {
		low1 += cutoff * (rng() * 2 - 1 - low1);
		low2 += cutoff * (low1 - low2);
		const noise = low2 * 2.2 * Math.exp(-t / 0.007);
		const attack = Math.min(1, t / 0.0015);
		let body = 0;
		for (const { freq, gain, decay } of partials)
			body += gain * Math.sin(TAU * freq * t) * Math.exp(-t / decay);
		return attack * (body + noise);
	});
}

/** A quiet, rounded "bup" that sinks in pitch: noticeable, but no buzzer. */
function softError(rng: Rng): Float32Array {
	const base = 330 * jitter(rng, 0.03);
	let phase = 0;
	return render(0.14, 0.15, (t) => {
		phase += (TAU * base * (0.72 + 0.28 * Math.exp(-t / 0.04))) / SAMPLE_RATE;
		const attack = Math.sin((Math.min(1, t / 0.008) * Math.PI) / 2);
		return (
			attack *
			Math.exp(-t / 0.04) *
			(Math.sin(phase) + 0.15 * Math.sin(2 * phase))
		);
	});
}

const KEY_PITCHES = [0.88, 0.92, 0.96, 1, 1.04, 1.08, 1.13, 1.18];

export function renderSounds(rng: Rng = seededRng(7)): SoundBank {
	return {
		key: KEY_PITCHES.map((pitch) => thock(rng, pitch, 0.45)),
		space: [0.7, 0.74].map((pitch) => thock(rng, pitch, 0.5)),
		error: [softError(rng), softError(rng)],
	};
}

/** Picks a clip index at random, never the same one twice in a row. */
export function pickVariant(
	count: number,
	previous: number | undefined,
	rng: Rng,
): number {
	if (previous === undefined || count < 2) return Math.floor(rng() * count);
	const roll = Math.floor(rng() * (count - 1));
	return roll >= previous ? roll + 1 : roll;
}

/** Encodes mono samples in [-1, 1] as a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array): Uint8Array {
	const dataBytes = samples.length * 2;
	const bytes = new Uint8Array(44 + dataBytes);
	const view = new DataView(bytes.buffer);
	const ascii = (offset: number, text: string) => {
		for (let i = 0; i < text.length; i++)
			view.setUint8(offset + i, text.charCodeAt(i));
	};
	ascii(0, "RIFF");
	view.setUint32(4, 36 + dataBytes, true);
	ascii(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, 1, true); // mono
	view.setUint32(24, SAMPLE_RATE, true);
	view.setUint32(28, SAMPLE_RATE * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	ascii(36, "data");
	view.setUint32(40, dataBytes, true);
	samples.forEach((sample, i) => {
		const clamped = Math.max(-1, Math.min(1, sample));
		view.setInt16(44 + i * 2, Math.round(clamped * 32_767), true);
	});
	return bytes;
}
