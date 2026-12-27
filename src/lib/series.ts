// Series section (Enes, 2026-12-21): loading episodes from lesezeit-data and their own practice
// cards. Deliberately apart from texts.ts / review.ts: series items never become Kelimeler cards,
// never enter the reading stats, and the pipeline never sees them.
import {
  ClipsFileSchema,
  clipVideoPath,
  EpisodeFileSchema,
  practiceItems,
  SERIES_INDEX_PATH,
  SeriesIndexSchema,
  seriesCardId,
  type ClipsFile,
  type EpisodeEntry,
  type EpisodeFile,
  type PracticeGroup,
  type SeriesIndex,
} from '../../shared/series';
import { db, type SeriesCardRow } from './db';
import { GitHubError, readDataBytes, readDataJson } from './github';
import type { SessionCard } from './session';
import { newFsrs, schedule, type Grade4 } from './srs';

/** New items one practice introduces; the next practice takes the next ones. */
export const SERIES_NEW_PER_SESSION = 10;
/** Reviews have no daily cap of their own: the series is small and practised per episode. */
export const SERIES_MAX_REVIEWS = 500;

const EMPTY_INDEX: SeriesIndex = { version: 1, series: [] };
const isNotFound = (e: unknown) => e instanceof GitHubError && e.status === 404;

/**
 * The episode list. Downloaded every time (it is tiny); the copy on the phone is used when there is
 * no connection. A repo without `series/` yet gives an empty list.
 */
export async function loadSeriesIndex(token: string): Promise<{ index: SeriesIndex; offline: boolean }> {
  try {
    const index = SeriesIndexSchema.parse(await readDataJson(token, SERIES_INDEX_PATH));
    await db.seriesCache.put({ id: 'index', updated: new Date().toISOString(), data: index });
    return { index, offline: false };
  } catch (e) {
    if (isNotFound(e)) return { index: EMPTY_INDEX, offline: false };
    const cached = SeriesIndexSchema.safeParse((await db.seriesCache.get('index'))?.data);
    if (cached.success) return { index: cached.data, offline: true };
    throw e;
  }
}

export function findEpisode(index: SeriesIndex, id: string): { entry: EpisodeEntry; seriesTitle: string } | undefined {
  for (const s of index.series) {
    const entry = s.episodes.find((e) => e.id === id);
    if (entry) return { entry, seriesTitle: s.title };
  }
  return undefined;
}

/** One episode: the phone's copy while it is up to date, otherwise downloaded again. */
export async function loadEpisode(token: string, entry: EpisodeEntry): Promise<EpisodeFile> {
  const row = await db.seriesCache.get(entry.id);
  const cached = row ? EpisodeFileSchema.safeParse(row.data) : undefined;
  if (cached?.success && row!.updated === entry.updated) return cached.data;
  try {
    const parsed = EpisodeFileSchema.safeParse(await readDataJson(token, entry.path));
    if (!parsed.success) throw new Error('Bölüm dosyası beklenen biçimde değil.');
    await db.seriesCache.put({ id: entry.id, updated: entry.updated, data: parsed.data });
    return parsed.data;
  } catch (e) {
    if (isNotFound(e)) throw new Error('Bu bölüm silinmiş; artık açılamıyor.');
    if (cached?.success) return cached.data; // an older copy beats nothing when offline
    throw e;
  }
}

/** The scene list of an episode: the phone's copy while it is up to date, otherwise downloaded again. */
export async function loadClips(token: string, entry: EpisodeEntry): Promise<ClipsFile> {
  if (!entry.clips) throw new Error('Bu bölümde henüz video yok.');
  const id = `${entry.id}/clips`;
  const row = await db.seriesCache.get(id);
  const cached = row ? ClipsFileSchema.safeParse(row.data) : undefined;
  if (cached?.success && row!.updated === entry.clips.updated) return cached.data;
  try {
    const parsed = ClipsFileSchema.safeParse(await readDataJson(token, entry.clips.path));
    if (!parsed.success) throw new Error('Video listesi beklenen biçimde değil.');
    await db.seriesCache.put({ id, updated: entry.clips.updated, data: parsed.data });
    return parsed.data;
  } catch (e) {
    if (cached?.success) return cached.data;
    throw e;
  }
}

/** One scene as MP4 bytes, kept on the phone after the first download. */
export async function loadClipVideo(token: string, entry: EpisodeEntry, clipId: string): Promise<ArrayBuffer> {
  if (!entry.clips) throw new Error('Bu bölümde henüz video yok.');
  const id = `${entry.id}/${clipId}`;
  const row = await db.seriesClips.get(id);
  if (row?.updated === entry.clips.updated) return row.data;
  try {
    const data = await readDataBytes(token, clipVideoPath(entry.clips.path, clipId));
    // A full phone must not stop the scene from playing.
    await db.seriesClips.put({ id, episodeId: entry.id, updated: entry.clips.updated, data }).catch((e: unknown) => console.warn('scene not cached', e));
    return data;
  } catch (e) {
    if (row) return row.data;
    throw e;
  }
}

/**
 * The practice cards of one episode in the shape the session composer expects. Items never
 * answered are new cards (no row yet); `createdAt` keeps the order of the episode file, so new
 * items come in the order Enes listed them.
 */
export async function episodeCards(ep: EpisodeFile, group: PracticeGroup, now = new Date()): Promise<SessionCard[]> {
  const rows = new Map((await db.seriesCards.where('episodeId').equals(ep.id).toArray()).map((r) => [r.id, r]));
  return practiceItems(ep, group).map((item, i) => {
    const id = seriesCardId(ep.id, item.id);
    const row = rows.get(id);
    const fsrs = row?.fsrs ?? newFsrs(now);
    return {
      id,
      kind: 'mwe', // matching "DE ↔ TR" only: no dictionary definition or synonym for series items
      display: item.de,
      lemma: item.de,
      meaning_tr: item.tr,
      contexts: [],
      createdAt: String(i).padStart(5, '0'),
      fsrs,
      due: row?.due ?? Date.parse(fsrs.due),
    };
  });
}

/** Saves an answer to a series item. Only `seriesCards` is written — never `cards` or `reviewLog`. */
export async function rateSeriesCard(episodeId: string, card: SessionCard, rating: Grade4, now = new Date()): Promise<SessionCard> {
  const fsrs = schedule(card.fsrs, now, rating);
  const row: SeriesCardRow = { id: card.id, episodeId, fsrs, due: Date.parse(fsrs.due), updatedAt: now.toISOString() };
  await db.seriesCards.put(row);
  return { ...card, fsrs, due: row.due };
}

/** How far an episode is: items answered at least once, and of those the ones due for review now. */
export async function episodeProgress(ep: EpisodeFile, now = Date.now()): Promise<{ total: number; started: number; due: number }> {
  const items = practiceItems(ep, 'hepsi');
  const ids = new Set(items.map((i) => seriesCardId(ep.id, i.id)));
  const own = (await db.seriesCards.where('episodeId').equals(ep.id).toArray()).filter((r) => ids.has(r.id));
  return { total: items.length, started: own.length, due: own.filter((r) => r.due <= now).length };
}
