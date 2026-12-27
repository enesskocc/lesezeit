// Cuts the short scenes of a series episode (Enes, 2026-12-27) from a video on this PC:
//   node scripts/series/clips.ts <video.mp4> <…/series/<series>/sXXeYY.clips.json> [clip id …]
// With ids only those scenes are cut again.
// The clip list comes from the private lesezeit-data repo and the MP4s are written next to it
// (series/<series>/sXXeYY/<clip id>.mp4). Neither the video nor the clips ever enter this repo.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { ClipsFileSchema, type SeriesClip } from '../../shared/series.ts';

const [video = '', listFile = '', ...only] = process.argv.slice(2);
if (!video || !listFile) throw new Error('usage: node scripts/series/clips.ts <video.mp4> <clips.json>');
if (path.resolve(listFile).startsWith(path.resolve(import.meta.dirname, '../..') + path.sep)) throw new Error('Clips must not be written into the public repo.');
const list = ClipsFileSchema.parse(JSON.parse(fs.readFileSync(listFile, 'utf8')));
const outDir = listFile.replace(/\.clips\.json$/, '');
await fs.promises.mkdir(outDir, { recursive: true });

// Loudness in 20 ms steps. `start` and `end` in the list are the times of the first and last spoken
// word (subtitle times are up to 1.5 s off, so check them against the sound); each cut moves to the
// quietest moment close to them: no half words.
const RATE = 8000;
const STEP = 0.02;
const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', video, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { maxBuffer: 2 ** 28 });
const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
function loudness(t: number): number {
  const from = Math.max(0, Math.round((t - 0.04) * RATE));
  const to = Math.min(samples.length, Math.round((t + 0.04) * RATE));
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i]! ** 2;
  return Math.sqrt(sum / Math.max(1, to - from));
}
function quietest(from: number, to: number): number {
  let best = from;
  for (let t = from; t <= to; t += STEP) if (loudness(t) < loudness(best)) best = t;
  return Math.max(0, best);
}

/** How loud a cut is compared with the scene itself; a high value may mean a cut inside a word. */
function edge(t: number, start: number, end: number): number {
  let sum = 0;
  let n = 0;
  for (let x = start; x < end; x += STEP, n++) sum += loudness(x);
  return loudness(t) / (sum / n);
}
const EDGE_LIMIT = 0.35;

const run = promisify(execFile);
async function cut(c: SeriesClip): Promise<string> {
  const start = quietest(c.start - 0.25, c.start + 0.06);
  const end = quietest(c.end - 0.06, c.end + 0.3);
  const len = end - start;
  const [a, z] = [edge(start, start, end), edge(end, start, end)];
  const loud = a > EDGE_LIMIT || z > EDGE_LIMIT ? `  LOUD CUT start ${a.toFixed(2)} end ${z.toFixed(2)}` : '';
  const out = path.join(outDir, `${c.id}.mp4`);
  await run('ffmpeg', [
    '-v', 'error', '-y', '-ss', start.toFixed(3), '-i', video, '-t', len.toFixed(3),
    '-vf', 'scale=-2:540', '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-pix_fmt', 'yuv420p', '-threads', '2',
    '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-af', `afade=t=in:d=0.05,afade=t=out:st=${(len - 0.08).toFixed(3)}:d=0.08`,
    '-map_metadata', '-1', '-movflags', '+faststart', out,
  ]);
  return `${c.id}: ${start.toFixed(2)}–${end.toFixed(2)} (${len.toFixed(1)} s, ${Math.round(fs.statSync(out).size / 1024)} KB)${loud}`;
}

const queue = list.clips.filter((c) => only.length === 0 || only.includes(c.id));
await Promise.all(
  Array.from({ length: 5 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) console.log(await cut(c));
  }),
);
