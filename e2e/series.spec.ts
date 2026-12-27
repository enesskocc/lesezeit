import { expect, test, type Page } from '@playwright/test';
import { API, FAKE_TOKEN, mockReaderApi, setupAndOpen, word } from './fixtures';

// Series section (Enes, 2026-12-21): its own tab, episodes, practice — never mixed with Kelimeler.
// The episode is synthetic: the real lists (sentences from the series) live only in lesezeit-data.

const DATA = `${API}/repos/enesskocc/lesezeit-data/contents`;
const EP_ID = 'test-s01e01';

const ITEMS = {
  words: [
    { id: 'das-testwort', de: 'das Testwort', tr: 'test kelimesi', extra: 'Das ist ein Testwort.' },
    { id: 'die-probe', de: 'die Probe', tr: 'deneme' },
    { id: 'ausdenken', de: 'ausdenken', tr: 'uydurmak' },
    { id: 'der-platzhalter', de: 'der Platzhalter', tr: 'yer tutucu' },
    { id: 'erfinden', de: 'erfinden', tr: 'icat etmek' },
  ],
  'alltag-words': [
    { id: 'quatsch', de: 'Quatsch', tr: 'saçmalık', extra: 'kaba', rude: 1 },
    { id: 'bingo-test', de: 'Bingo Test', tr: '(anlamsız ifade)', extra: 'kullanma', avoid: true, noPractice: true },
  ],
  'alltag-sentences': [
    { id: 'na-klar', de: 'Na klar!', tr: 'Tabii ki!' },
    { id: 'mal-sehen', de: 'Mal sehen.', tr: 'Bakalım.' },
  ],
  idioms: [{ id: 'auf-dem-teppich-bleiben', de: 'auf dem Teppich bleiben', tr: 'gerçekçi olmak' }],
};
const TITLES: Record<string, string> = {
  words: 'Kelimeler (B2 üstü)',
  'alltag-words': 'Alltagssprache · kelimeler',
  'alltag-sentences': 'Alltagssprache · cümleler',
  idioms: 'Kalıplar ve deyimler',
};
const episode = {
  version: 1,
  id: EP_ID,
  series: 'test',
  season: 1,
  episode: 1,
  title: 'Testfolge',
  updated: '2026-12-21',
  sections: Object.entries(ITEMS).map(([id, items]) => ({
    id,
    title: TITLES[id],
    extraLabel: id === 'words' ? 'Bölümdeki kullanım' : 'Not',
    items,
  })),
};
const index = {
  version: 1,
  series: [
    {
      id: 'test',
      title: 'Testserie',
      episodes: [{ id: EP_ID, season: 1, episode: 1, title: 'Testfolge', updated: '2026-12-21', path: 'series/test/s01e01.json', items: 10 }],
    },
  ],
};
type Item = { de: string; tr: string; noPractice?: boolean };
const byDe = new Map<string, Item>(Object.values(ITEMS).flat().map((i) => [i.de, i]));
const PRACTISABLE = [...byDe.values()].filter((i) => !i.noPractice).length; // 9

async function mockSeries(page: Page) {
  await page.route(`${DATA}/series/index.json`, (route) => route.fulfill({ json: index }));
  await page.route(`${DATA}/series/test/s01e01.json`, (route) => route.fulfill({ json: episode }));
}

/** Reads the app's IndexedDB directly. */
async function readDb(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('lesezeit');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const all = (store: string) =>
      new Promise<{ id: string; episodeId?: string }[]>((resolve, reject) => {
        const q = db.transaction(store).objectStore(store).getAll();
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
    const out = { seriesCards: await all('seriesCards'), cards: await all('cards'), reviewLog: await all('reviewLog') };
    db.close();
    return out;
  });
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches every pair of the round correctly; every tile must be an item of this episode. */
async function matchAll(page: Page, pause: () => Promise<void> = async () => {}) {
  await expect(page.getByTestId('ex-match')).toBeVisible();
  for (const left of await page.locator('[data-side="l"]').allInnerTexts()) {
    const item = byDe.get(left);
    expect(item, `"${left}" is not an item of this episode`).toBeDefined();
    expect(item!.noPractice, 'items without a real translation stay out of the practice').toBeFalsy();
    await page.locator('[data-side="l"]').filter({ hasText: new RegExp(`^${escapeRe(left)}$`) }).click();
    await page.locator('[data-side="r"]').filter({ hasText: new RegExp(`^${escapeRe(item!.tr)}$`) }).click();
  }
  await expect(page.getByTestId('feedback')).toContainText(/hatasız/);
  await pause();
  await page.getByRole('button', { name: 'Devam' }).click();
}

/** Plays rounds until the summary shows; returns the number of rounds. */
async function playToEnd(page: Page, pause?: () => Promise<void>) {
  let last: string | null = null;
  for (let n = 0; n < 20; n++) {
    // The next round (a new data-step) or the summary — never the round just finished.
    const next = page.locator(`[data-step]:not([data-step="${last}"]), [data-testid="series-summary"]`).first();
    await expect(next).toBeVisible();
    if (await page.getByTestId('series-summary').isVisible()) return n;
    last = await next.getAttribute('data-step');
    await matchAll(page, pause);
  }
  throw new Error('practice never ended');
}

async function saveToken(page: Page) {
  await page.goto('./');
  await page.locator('input[name="github-token"]').fill(FAKE_TOKEN);
  await page.getByRole('button', { name: 'Kaydet ve test et' }).click();
  await expect(page.getByRole('link', { name: 'Bugün', exact: true })).toHaveAttribute('aria-current', 'page');
}

const counts = (page: Page) => page.getByTestId('series-counts');

test.beforeEach(async ({ page }) => {
  await mockReaderApi(page);
  await mockSeries(page);
  await page.route('**/lesezeit/dict/**', (route) => route.abort());
});

test('ACCEPTANCE: Dizi tab → episode → practice with only its items; progress goes to the series table only', async ({ page }) => {
  test.setTimeout(120_000);
  await page.clock.install({ time: new Date('2026-12-21T18:00:00') });
  await saveToken(page);
  await page.getByRole('link', { name: 'Dizi', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dizi' })).toBeVisible();
  const ep = page.getByRole('link', { name: /Bölüm 1: „Testfolge“/ });
  await expect(ep).toContainText('henüz başlanmadı');
  await ep.click();

  await expect(page.getByRole('heading', { name: 'Testfolge' })).toBeVisible();
  await expect(counts(page)).toHaveText(`${PRACTISABLE} madde · 0 çalışıldı · 0 tekrar`);

  // The list: sections closed, rude and "never use" items marked.
  await expect(page.getByTestId('series-section')).toHaveCount(4);
  await page.getByText('Alltagssprache · kelimeler').click();
  await expect(page.getByTestId('series-item').filter({ hasText: 'Quatsch' })).toContainText('kaba');
  await expect(page.getByTestId('series-item').filter({ hasText: 'Bingo Test' })).toContainText('kullanma');
  await page.getByText('Kelimeler (B2 üstü)').click();
  await expect(page.getByText('„Das ist ein Testwort.“')).toBeVisible();

  // Search across all sections.
  await page.getByRole('searchbox', { name: 'Bu bölümde ara' }).fill('teppich');
  await expect(page.getByTestId('series-item')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Bu bölümde ara' }).fill('');

  // A group with fewer than 5 items cannot make a matching round; pressing it again keeps it chosen.
  await page.getByRole('button', { name: 'Kalıplar' }).click();
  await page.getByRole('button', { name: 'Kalıplar' }).click();
  await expect(page.getByRole('button', { name: 'Kalıplar' })).toHaveAttribute('aria-pressed', 'true');
  await expect(counts(page)).toHaveText('1 madde · 0 çalışıldı · 0 tekrar');
  await expect(page.getByRole('button', { name: 'En az 5 madde gerekli' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Serbest alıştır' })).toBeDisabled();
  await page.getByRole('button', { name: 'Hepsi' }).click();

  await page.getByRole('button', { name: `Alıştırmayı başlat · ${PRACTISABLE}` }).click();
  await expect(page.getByTestId('series-practice')).toContainText('Bölüm 1 · Hepsi');
  const rounds = await playToEnd(page, () => page.clock.fastForward(45_000));
  expect(rounds).toBeGreaterThanOrEqual(2);
  await expect(page.getByTestId('series-summary')).toContainText('Alıştırma bitti');
  await expect(page.getByTestId('series-summary')).toContainText(`${PRACTISABLE} yeni madde`);

  const stored = await readDb(page);
  expect(stored.seriesCards).toHaveLength(PRACTISABLE);
  expect(stored.seriesCards.every((c) => c.id.startsWith(`${EP_ID}/`) && c.episodeId === EP_ID)).toBe(true);
  expect(stored.cards, 'series answers never become Kelimeler cards').toEqual([]);
  expect(stored.reviewLog, 'series answers never enter the Kelimeler log').toEqual([]);

  await page.getByRole('link', { name: 'Bölüme dön' }).click();
  await expect(counts(page)).toHaveText(`${PRACTISABLE} madde · ${PRACTISABLE} çalışıldı · 0 tekrar`);
  await expect(page.getByRole('button', { name: 'Şimdilik tekrar yok' })).toBeDisabled();
  await expect(page.getByText(/Sıradaki tekrar .* sonra\./)).toBeVisible();

  // A month later every item is due again as a review (FSRS gives a few days after three right rounds).
  await page.clock.setSystemTime(new Date('2027-01-21T18:00:00'));
  await page.reload();
  await expect(counts(page)).toContainText(`${PRACTISABLE} tekrar`);
  await page.getByRole('link', { name: '← Dizi' }).click();
  await expect(page.getByRole('link', { name: /Bölüm 1/ })).toContainText(`${PRACTISABLE} tekrar bekliyor`);

  await page.getByRole('link', { name: 'Kelimeler' }).click();
  await expect(page.getByText('Henüz kart yok.')).toBeVisible();
});

test('a reading card never shows up in the series practice; free practice leaves the schedule alone', async ({ page }) => {
  await setupAndOpen(page);
  await page.getByRole('button', { name: /Tahmin modu: açık/ }).click();
  await word(page, 0, 2).click(); // "morgen"
  await page.getByRole('button', { name: '+ Kartlara ekle' }).click();
  await expect(page.getByRole('button', { name: 'Kartlarda' })).toBeDisabled();
  await page.getByTestId('scrim').click({ position: { x: 20, y: 20 } });

  await page.getByRole('link', { name: 'Dizi', exact: true }).click();
  await page.getByRole('link', { name: /Bölüm 1/ }).click();
  await page.getByRole('button', { name: 'Serbest alıştır' }).click();
  await expect(page.getByTestId('series-practice')).toContainText('serbest');
  await playToEnd(page); // matchAll fails on any tile that is not an item of this episode

  const stored = await readDb(page);
  expect(stored.seriesCards, 'free practice on new items changes no schedule').toEqual([]);
  expect(stored.cards.map((c) => c.id)).toEqual(['w:morgen']);
  expect(stored.reviewLog).toEqual([]);

  // "Bitir" ends a practice at once and leads back to the episode.
  await page.getByRole('link', { name: 'Bölüme dön' }).click();
  await page.getByRole('button', { name: /Alıştırmayı başlat/ }).click();
  await expect(page.getByTestId('ex-match')).toBeVisible();
  await page.getByRole('button', { name: 'Bitir' }).click();
  await expect(page.getByTestId('series-summary')).toContainText('Şu an tekrar yok');
  await page.getByRole('link', { name: 'Bölüme dön' }).click();
  await expect(page.getByRole('heading', { name: 'Testfolge' })).toBeVisible();
});

test('an episode opened once also opens without internet', async ({ page }) => {
  await saveToken(page);
  await page.goto(`./#/dizi/${EP_ID}`);
  await expect(page.getByRole('heading', { name: 'Testfolge' })).toBeVisible();

  await page.unroute(`${DATA}/series/index.json`);
  await page.unroute(`${DATA}/series/test/s01e01.json`);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Testfolge' })).toBeVisible();
  await page.getByRole('link', { name: '← Dizi' }).click();
  await expect(page.getByText('İnternet yok: telefondaki liste gösteriliyor.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Bölüm 1/ })).toBeVisible();
});

// ---- Videolar (Enes, 2026-12-27): scenes of the episode, watching only ----

const CLIPS = [
  { id: 'eins', item: 'na-klar', start: 1, end: 3, de: 'Na klar! Komm rein.', mark: 'Na klar!', tr: 'Tabii ki! İçeri gel.', wrong: 'Hava açık! Dışarı çık.' },
  { id: 'zwei', item: 'quatsch', start: 5, end: 7, de: 'So ein Quatsch.', mark: 'Quatsch', tr: 'Ne saçmalık.', wrong: 'Ne güzel bir gün.' },
  { id: 'drei', item: 'mal-sehen', start: 9, end: 11, de: 'Mal sehen.', mark: 'Mal sehen', tr: 'Bakalım.', wrong: 'Bir kez gördüm.' },
];

/**
 * The episode with three scenes. WebKit on Windows cannot decode MP4, so the player is a stub: the
 * first `blocked` play() calls are refused like iOS refuses sound before a tap, later ones "end" at once.
 */
async function mockClips(page: Page, blocked = 0) {
  const loaded: string[] = [];
  const entry = { ...index.series[0]!.episodes[0]!, clips: { path: 'series/test/s01e01.clips.json', updated: '2026-12-27', count: CLIPS.length } };
  await page.route(`${DATA}/series/index.json`, (route) => route.fulfill({ json: { version: 1, series: [{ ...index.series[0]!, episodes: [entry] }] } }));
  await page.route(`${DATA}/series/test/s01e01.clips.json`, (route) =>
    route.fulfill({ json: { version: 1, episodeId: EP_ID, updated: '2026-12-27', clips: CLIPS } }),
  );
  await page.route(`${DATA}/series/test/s01e01/*.mp4`, (route) => {
    loaded.push(route.request().url().split('/').pop()!);
    return route.fulfill({ body: 'synthetic', contentType: 'application/octet-stream' });
  });
  await page.addInitScript((refuse) => {
    let left = refuse;
    const media = HTMLMediaElement.prototype;
    Object.defineProperty(media, 'src', { configurable: true, set() {}, get: () => '' });
    media.load = () => {};
    media.pause = () => {};
    media.play = function (this: HTMLMediaElement) {
      if (left-- > 0) return Promise.reject(new DOMException('tap first', 'NotAllowedError'));
      setTimeout(() => this.dispatchEvent(new Event('ended')), 30);
      return Promise.resolve();
    };
  }, blocked);
  return loaded;
}

const position = (page: Page) => page.getByTestId('clip-position');
const choice = (page: Page, text: string) => page.getByTestId('clip-choice').filter({ hasText: text });

async function swipe(page: Page, fromY: number, toY: number) {
  const feed = page.getByTestId('series-clips');
  await feed.dispatchEvent('touchstart', { touches: [{ identifier: 1, clientX: 200, clientY: fromY }] });
  await feed.dispatchEvent('touchend', { touches: [], changedTouches: [{ identifier: 1, clientX: 200, clientY: toY }] });
}

test('ACCEPTANCE: Videolar → listen, choose, see the line; swipe; nothing is written to any practice', async ({ page }) => {
  const loaded = await mockClips(page, 1);
  await saveToken(page);
  await page.goto(`./#/dizi/${EP_ID}`);
  await page.getByRole('link', { name: '▶ Videolar · 3 sahne' }).click();

  // iOS: the first scene waits for a tap; no choices and no German line before it has been heard.
  await expect(position(page)).toHaveText('1/3');
  await expect(page.getByTestId('clip-choice')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sahneyi oynat' }).click();
  await expect(page.getByTestId('clip-choice')).toHaveCount(2);
  await expect(page.getByText('Komm rein.')).toHaveCount(0);

  // Right: the wrong text goes away, the line shows with the item marked.
  await choice(page, 'Tabii ki! İçeri gel.').click();
  await expect(page.getByTestId('clip-choice')).toHaveCount(1);
  await expect(page.locator('mark')).toHaveText('Na klar!');
  await expect(page.getByRole('status')).toContainText('Na klar! Komm rein.');
  await expect(page.getByRole('status')).toContainText('Tabii ki!');

  // Replay twice: the answer stays.
  await page.getByRole('button', { name: /Tekrar izle/ }).click();
  await page.getByRole('button', { name: /Tekrar izle/ }).click();
  await expect(page.locator('mark')).toHaveText('Na klar!');

  // Swipe up, a small move (no swipe), back down, up again: the first answer is still there.
  await swipe(page, 600, 300);
  await expect(position(page)).toHaveText('2/3');
  await swipe(page, 600, 570);
  await expect(position(page)).toHaveText('2/3');
  await swipe(page, 300, 600);
  await expect(position(page)).toHaveText('1/3');
  await expect(page.locator('mark')).toHaveText('Na klar!');
  await swipe(page, 300, 600); // already the first scene
  await expect(position(page)).toHaveText('1/3');
  await swipe(page, 600, 300);

  // Wrong: both choices stay, marked.
  await choice(page, 'Ne güzel bir gün.').click();
  await expect(page.getByTestId('clip-choice')).toHaveCount(2);
  await expect(choice(page, 'Ne saçmalık.')).toContainText('✓');
  await expect(choice(page, 'Ne güzel bir gün.')).toContainText('✗');
  await expect(page.getByRole('status')).toContainText('kaba');

  await page.getByRole('button', { name: /Sonraki/ }).click();
  await expect(position(page)).toHaveText('3/3');
  await page.getByRole('button', { name: /Geç/ }).click(); // skipped, not answered
  await expect(page.getByTestId('clips-summary')).toContainText('3 sahne · bu sefer 1 doğru · 1 yanlış');

  // From the start again: asked anew, and every scene was downloaded only once.
  await page.getByRole('button', { name: 'Baştan izle' }).click();
  await expect(position(page)).toHaveText('1/3');
  await expect(page.getByTestId('clip-choice')).toHaveCount(2);
  expect(loaded.sort()).toEqual(['drei.mp4', 'eins.mp4', 'zwei.mp4']);

  await page.getByRole('link', { name: 'Kapat' }).click();
  await expect(page.getByRole('heading', { name: 'Testfolge' })).toBeVisible();
  const stored = await readDb(page);
  expect([stored.seriesCards, stored.cards, stored.reviewLog]).toEqual([[], [], []]);
});

test('Videolar goes on where it stopped; "Başa dön" and a finished feed start over', async ({ page }) => {
  await mockClips(page);
  await saveToken(page);
  await page.goto(`./#/dizi/${EP_ID}/videolar`);
  await expect(position(page)).toHaveText('1/3');
  await expect(page.getByRole('button', { name: 'Başa dön' })).toHaveCount(0);
  await page.getByRole('button', { name: /Geç/ }).click();
  await expect(position(page)).toHaveText('2/3');

  await page.getByRole('link', { name: 'Kapat' }).click();
  await page.getByRole('link', { name: /Videolar/ }).click();
  await expect(position(page)).toHaveText('2/3');
  await page.reload();
  await expect(position(page)).toHaveText('2/3');

  await page.getByRole('button', { name: 'Başa dön' }).click();
  await expect(position(page)).toHaveText('1/3');
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: /Geç/ }).click();
  await expect(page.getByTestId('clips-summary')).toBeVisible();
  await page.getByRole('link', { name: 'Bölüme dön' }).click();
  await page.getByRole('link', { name: /Videolar/ }).click();
  await expect(position(page)).toHaveText('1/3');
});

test('a scene that cannot be downloaded says so and can be retried; downloaded scenes play offline', async ({ page }) => {
  await mockClips(page);
  await saveToken(page);
  await page.route(`${DATA}/series/test/s01e01/eins.mp4`, (route) => route.abort());
  await page.goto(`./#/dizi/${EP_ID}/videolar`);
  await expect(page.getByRole('alert')).toContainText('GitHub’a bağlanılamadı');
  await page.unroute(`${DATA}/series/test/s01e01/eins.mp4`);
  await page.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect(page.getByTestId('clip-choice')).toHaveCount(2);
  await page.getByRole('button', { name: /Geç/ }).click();
  await expect(position(page)).toHaveText('2/3');
  await expect(page.getByTestId('clip-choice')).toHaveCount(2);

  await page.route(`${API}/**`, (route) => route.abort());
  await page.reload();
  await expect(position(page)).toHaveText('2/3');
  await expect(page.getByTestId('clip-choice')).toHaveCount(2);
  await page.getByRole('button', { name: 'Başa dön' }).click();
  await expect(position(page)).toHaveText('1/3');
  await expect(page.getByTestId('clip-choice')).toHaveCount(2);
});

test('an episode without scenes has no Videolar button; the address says so and leads back', async ({ page }) => {
  await saveToken(page);
  await page.goto(`./#/dizi/${EP_ID}`);
  await expect(page.getByRole('heading', { name: 'Testfolge' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Videolar/ })).toHaveCount(0);
  await page.goto(`./#/dizi/${EP_ID}/videolar`);
  await expect(page.getByRole('alert')).toHaveText('Bu bölümde henüz video yok.');
  await page.getByRole('link', { name: /Bölüm 1/ }).click();
  await expect(page.getByRole('heading', { name: 'Testfolge' })).toBeVisible();
});
