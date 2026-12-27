// Series vocabulary (Enes, 2026-12-21): word lists Enes makes from a series he watches (first:
// "Almania"), one file per episode in the private lesezeit-data repo (`series/`). Completely separate
// from the reading texts: own screens, own cards, own practice — nothing here touches Kelimeler.
import { z } from 'zod';

export const SERIES_INDEX_PATH = 'series/index.json';

const SeriesItemSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/), // stable within the episode: progress is stored under it
  de: z.string().min(1),
  tr: z.string().min(1),
  extra: z.string().optional(), // the line from the episode, or a note
  rude: z.union([z.literal(1), z.literal(2)]).optional(), // 1 = "kaba", 2 = "çok kaba"
  avoid: z.boolean().optional(), // understand it, never use it
  noPractice: z.boolean().optional(), // no real translation to match (left out of the practice)
});
export type SeriesItem = z.infer<typeof SeriesItemSchema>;

const SeriesSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  intro: z.string().optional(),
  extraLabel: z.string().optional(), // column title of `extra` ("Bölümdeki kullanım", "Not")
  items: z.array(SeriesItemSchema),
});
export type SeriesSection = z.infer<typeof SeriesSectionSchema>;

export const EpisodeFileSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^[a-z0-9-]+$/),
  series: z.string(),
  season: z.number().int(),
  episode: z.number().int(),
  title: z.string(),
  updated: z.string(), // changes whenever the file is corrected → the app downloads it again
  sections: z.array(SeriesSectionSchema),
});
export type EpisodeFile = z.infer<typeof EpisodeFileSchema>;

const EpisodeEntrySchema = EpisodeFileSchema.pick({ id: true, season: true, episode: true, title: true, updated: true }).extend({
  path: z.string().regex(/^series\/[a-z0-9/-]+\.json$/),
  items: z.number().int(),
  // Short scenes of the episode (2026-12-27); episodes without them have no "Videolar" button.
  clips: z.object({ path: z.string().regex(/^series\/[a-z0-9/-]+\.clips\.json$/), updated: z.string(), count: z.number().int() }).optional(),
});
export type EpisodeEntry = z.infer<typeof EpisodeEntrySchema>;

export const SeriesIndexSchema = z.object({
  version: z.literal(1),
  series: z.array(z.object({ id: z.string(), title: z.string(), episodes: z.array(EpisodeEntrySchema) })),
});
export type SeriesIndex = z.infer<typeof SeriesIndexSchema>;

/** One scene of 2–8 seconds in which an item of the episode is said, with a two-choice question. */
const SeriesClipSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/), // also the file name: <episode folder>/<id>.mp4
    item: z.string(), // SeriesItem id
    start: z.number(), // seconds in the episode (used by scripts/series/clips.ts)
    end: z.number(),
    de: z.string().min(1), // what is said
    mark: z.string().min(1), // the part of `de` to highlight
    tr: z.string().min(1),
    wrong: z.string().min(1), // the wrong Turkish choice
  })
  .refine((c) => c.end > c.start && c.de.includes(c.mark) && c.tr !== c.wrong, 'invalid clip');
export type SeriesClip = z.infer<typeof SeriesClipSchema>;

export const ClipsFileSchema = z.object({ version: z.literal(1), episodeId: z.string(), updated: z.string(), clips: z.array(SeriesClipSchema) });
export type ClipsFile = z.infer<typeof ClipsFileSchema>;

/** "series/x/s01e01.clips.json" + "abc" → "series/x/s01e01/abc.mp4". */
export const clipVideoPath = (clipsPath: string, clipId: string) => `${clipsPath.replace(/\.clips\.json$/, '')}/${clipId}.mp4`;

/** Practice groups (Enes picks one before a practice): which sections each takes. */
export const PRACTICE_GROUPS = {
  hepsi: { label: 'Hepsi', match: () => true },
  kelime: { label: 'Kelimeler', match: (id: string) => id.endsWith('words') },
  cumle: { label: 'Cümleler', match: (id: string) => id.endsWith('sentences') },
  kalip: { label: 'Kalıplar', match: (id: string) => id === 'idioms' },
} as const;
export type PracticeGroup = keyof typeof PRACTICE_GROUPS;
export const isPracticeGroup = (s: string | null): s is PracticeGroup => s !== null && Object.hasOwn(PRACTICE_GROUPS, s);

/** Items of an episode that can take part in a practice of this group. */
export function practiceItems(ep: EpisodeFile, group: PracticeGroup): SeriesItem[] {
  return ep.sections.filter((s) => PRACTICE_GROUPS[group].match(s.id)).flatMap((s) => s.items.filter((i) => !i.noPractice));
}

/** Card id of an item: episode and item, so two episodes never share a card. */
export const seriesCardId = (episodeId: string, itemId: string) => `${episodeId}/${itemId}`;
