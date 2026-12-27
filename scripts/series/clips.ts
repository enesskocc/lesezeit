// Cuts the short scenes of a series episode (Enes, 2026-12-27) from a video on this PC:
//   node scripts/series/clips.ts <video.mp4> <…/series/<series>/sXXeYY.clips.json>
// The clip list comes from the private lesezeit-data repo and the MP4s are written next to it
// (series/<series>/sXXeYY/<clip id>.mp4). Neither the video nor the clips ever enter this repo.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { ClipsFileSchema, type SeriesClip } from '../../shared/series.ts';

const [video = '', listFile = ''] = process.argv.slice(2);
if (!video || !listFile) throw new Error('usage: node scripts/series/clips.ts <video.mp4> <clips.json>');
if (path.resolve(listFile).startsWith(path.resolve(import.meta.dirname, '../..') + path.sep)) throw new Error('Clips must not be written into the public repo.');
const list = ClipsFileSchema.parse(JSON.parse(fs.readFileSync(listFile, 'utf8')));
const outDir = listFile.replace(/\.clips\.json$/, '');
await fs.promises.mkdir(outDir, { recursive: true });

// Loudness in 20 ms steps. Subtitle times are a little loose, so each cut moves to the quietest
// moment around it: no half words at the start or the end.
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

const run = promisify(execFile);
async function cut(c: SeriesClip): Promise<string> {
  const start = quietest(c.start - 0.5, c.start + 0.05);
  const end = quietest(c.end - 0.05, c.end + 0.6);
  const len = end - start;
  const out = path.join(outDir, `${c.id}.mp4`);
  await run('ffmpeg', [
    '-v', 'error', '-y', '-ss', start.toFixed(3), '-i', video, '-t', len.toFixed(3),
    '-vf', 'scale=-2:540', '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-pix_fmt', 'yuv420p', '-threads', '2',
    '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-af', `afade=t=in:d=0.05,afade=t=out:st=${(len - 0.08).toFixed(3)}:d=0.08`,
    '-map_metadata', '-1', '-movflags', '+faststart', out,
  ]);
  return `${c.id}: ${start.toFixed(2)}–${end.toFixed(2)} (${len.toFixed(1)} s, ${Math.round(fs.statSync(out).size / 1024)} KB)`;
}

const queue = [...list.clips];
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) console.log(await cut(c));
  }),
);
