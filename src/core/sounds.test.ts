import { describe, expect, it } from "vitest";
import { seededRng } from "./rng.ts";
import { encodeWav, pickVariant, renderSounds, SAMPLE_RATE } from "./sounds.ts";

const peak = (samples: Float32Array) =>
	samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);

describe("renderSounds", () => {
	const bank = renderSounds();

	it("renders short clips without clipping or clicks at the edges", () => {
		for (const clip of Object.values(bank).flat()) {
			expect(clip.length / SAMPLE_RATE).toBeLessThan(0.2);
			expect(peak(clip)).toBeGreaterThan(0.1);
			expect(peak(clip)).toBeLessThan(0.7);
			expect(Math.abs(clip[0] as number)).toBeLessThan(0.01);
			expect(Math.abs(clip.at(-1) as number)).toBeLessThan(0.01);
		}
	});

	it("keeps errors quieter than keys", () => {
		const loudestError = Math.max(...bank.error.map(peak));
		expect(loudestError).toBeLessThan(Math.min(...bank.key.map(peak)));
	});
});

describe("pickVariant", () => {
	it("uses every variant but never repeats one back to back", () => {
		const rng = seededRng(1);
		const seen = new Set<number>();
		let previous: number | undefined;
		for (let i = 0; i < 200; i++) {
			const next = pickVariant(8, previous, rng);
			expect(next).not.toBe(previous);
			seen.add(next);
			previous = next;
		}
		expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
	});
});

describe("encodeWav", () => {
	it("writes a 16-bit mono PCM header and samples", () => {
		const wav = Buffer.from(encodeWav(new Float32Array([0, 1, -1])));
		expect(wav.toString("latin1", 0, 4)).toBe("RIFF");
		expect(wav.toString("latin1", 8, 16)).toBe("WAVEfmt ");
		expect(wav.readUInt32LE(24)).toBe(SAMPLE_RATE);
		expect(wav.readUInt32LE(40)).toBe(6);
		expect(wav.readInt16LE(46)).toBe(32_767);
		expect(wav.readInt16LE(48)).toBe(-32_767);
	});
});
