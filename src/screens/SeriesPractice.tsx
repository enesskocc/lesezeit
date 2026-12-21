import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { isPracticeGroup, PRACTICE_GROUPS, type EpisodeFile } from '../../shared/series';
import type { Answer } from '../components/vocab/common';
import { Matching } from '../components/vocab/Matching';
import { episodeCards, rateSeriesCard, SERIES_MAX_REVIEWS, SERIES_NEW_PER_SESSION } from '../lib/series';
import { isRated, nextItem, recordItem, startSession, type Context, type Item, type SessionCard, type SessionState } from '../lib/session';
import { stopSpeaking } from '../lib/speech';
import { formatInterval } from '../lib/srs';
import { EpisodeHeading, useEpisode } from './SeriesEpisode';

interface Run {
  s: SessionState;
  ctx: Context;
}

/**
 * Matching practice with one episode's items only (Enes, 2026-12-21). Same rounds and schedule as
 * Kelimeler, but every card, filler and answer stays inside the episode: no reading-text card ever
 * appears here, and nothing here is written to `cards` or `reviewLog`.
 */
function Practice({ ep, seriesTitle }: { ep: EpisodeFile; seriesTitle: string }) {
  const [params] = useSearchParams();
  const free = params.get('serbest') === '1';
  const groupParam = params.get('grup');
  const group = isPracticeGroup(groupParam) ? groupParam : 'hepsi';
  const back = `/dizi/${ep.id}${group === 'hepsi' ? '' : `?grup=${group}`}`;
  const run = useRef<Run | null>(null);
  const [item, setItem] = useState<Item | null | undefined>(undefined); // undefined = loading
  const [stats, setStats] = useState({ answers: 0, correct: 0, fresh: 0 });
  const [ended, setEnded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const shownItem = useRef<Item | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cards = await episodeCards(ep, group);
      const now = Date.now();
      const s = startSession({ minutes: 0, newLeft: SERIES_NEW_PER_SESSION, reviewsLeft: SERIES_MAX_REVIEWS, free }, now);
      const ctx: Context = { cards, mwes: [], rand: Math.random };
      if (cancelled) return;
      run.current = { s, ctx };
      const first = nextItem(s, ctx, now);
      shownItem.current = first;
      setItem(first);
      if (!first) setEnded(true);
    })().catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      stopSpeaking();
    };
  }, [ep, group, free]);

  const onDone = async (answers: Answer[]) => {
    const r = run.current;
    // A double tap must not record twice (same guard as the Kelimeler session).
    if (!r || !item || saving.current || shownItem.current !== item) return;
    saving.current = true;
    try {
      const before = new Map<string, SessionCard['fsrs']['state']>();
      const results = new Map<string, boolean>();
      let fresh = 0;
      let reviews = 0;
      for (const a of answers) {
        const card = r.ctx.cards.find((c) => c.id === a.cardId);
        if (!card) continue;
        const now = new Date();
        results.set(a.cardId, a.correct);
        if (!isRated(r.s, card, now.getTime(), reviews)) continue; // free practice: the schedule stays
        before.set(a.cardId, card.fsrs.state);
        if (card.fsrs.state === 0 && !r.s.introduced.has(card.id)) fresh++;
        if (card.fsrs.state === 2) reviews++;
        const updated = await rateSeriesCard(ep.id, card, a.rating, now);
        r.ctx.cards = r.ctx.cards.map((c) => (c.id === updated.id ? updated : c));
      }
      recordItem(r.s, item, results, before);
      setStats((st) => ({
        answers: st.answers + answers.length,
        correct: st.correct + answers.filter((a) => a.correct).length,
        fresh: st.fresh + fresh,
      }));
      const next = nextItem(r.s, r.ctx, Date.now());
      shownItem.current = next;
      setItem(next);
      if (!next) setEnded(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      saving.current = false;
    }
  };

  const backLink = (
    <Link to={back} className="text-sm text-muted">
      ← <EpisodeHeading seriesTitle={seriesTitle} ep={ep} />
    </Link>
  );
  if (error) {
    return (
      <>
        {backLink}
        <p className="mt-3 text-bad" role="alert">
          {error}
        </p>
      </>
    );
  }
  if (item === undefined) return <p className="text-muted">Yükleniyor…</p>;

  const r = run.current!;
  if (ended || !item) {
    const now = Date.now();
    const nextDue = r.ctx.cards.filter((c) => c.fsrs.state !== 0 && c.due > now).reduce((min, c) => Math.min(min, c.due), Infinity);
    return (
      <div data-testid="series-summary">
        <h1 className="mb-2 font-read text-[24px] font-semibold">{stats.answers ? 'Alıştırma bitti' : 'Şu an tekrar yok'}</h1>
        {stats.answers > 0 && (
          <p className="card tabular-nums">
            {stats.answers} cevap · %{Math.round((stats.correct / stats.answers) * 100)} doğru
            {stats.fresh > 0 && ` · ${stats.fresh} yeni madde`}
          </p>
        )}
        {Number.isFinite(nextDue) && <p className="mt-3 text-sm text-muted">Bu bölümde sıradaki tekrar {formatInterval(nextDue - now)} sonra.</p>}
        <Link to={back} className="btn-primary mt-4 block text-center">
          Bölüme dön
        </Link>
      </div>
    );
  }

  return (
    <div data-testid="series-practice">
      <div className="mb-3 flex items-center gap-2.5">
        <span className="label min-w-0 flex-1 truncate">
          Bölüm {ep.episode} · {PRACTICE_GROUPS[group].label}
          {item.repeat && ' · tekrar'}
          {free && ' · serbest'}
        </span>
        <button className="btn py-1.5" onClick={() => setEnded(true)}>
          Bitir
        </button>
      </div>
      <div key={r.s.count} data-step={r.s.count}>
        <Matching pairs={item.pairs} mode={item.mode} onDone={onDone} />
      </div>
    </div>
  );
}

export function SeriesPractice({ token }: { token: string }) {
  const state = useEpisode(token);
  if (state.kind === 'loading') return <p className="text-muted">Yükleniyor…</p>;
  if (state.kind === 'error') {
    return (
      <>
        <Link to="/dizi" className="text-sm text-muted">
          ← Dizi
        </Link>
        <p className="mt-3 text-bad" role="alert">
          {state.message}
        </p>
      </>
    );
  }
  return <Practice ep={state.ep} seriesTitle={state.seriesTitle} />;
}
