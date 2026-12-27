import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { isPracticeGroup, PRACTICE_GROUPS, type EpisodeEntry, type EpisodeFile, type PracticeGroup, type SeriesItem, type SeriesSection } from '../../shared/series';
import { SpeakButton } from '../components/vocab/common';
import { fold, MATCH_MIN } from '../lib/exercises';
import { episodeCards, findEpisode, loadEpisode, loadSeriesIndex, SERIES_MAX_REVIEWS, SERIES_NEW_PER_SESSION } from '../lib/series';
import { dueCounts, matchable } from '../lib/session';
import { formatInterval } from '../lib/srs';

export type EpisodeState =
  | { kind: 'loading' }
  | { kind: 'ok'; ep: EpisodeFile; entry: EpisodeEntry; seriesTitle: string }
  | { kind: 'error'; message: string };

/** The episode of the `:id` route, from the phone's copy when it is up to date. */
export function useEpisode(token: string): EpisodeState {
  const { id = '' } = useParams();
  const [state, setState] = useState<EpisodeState>({ kind: 'loading' });
  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    (async () => {
      const { index } = await loadSeriesIndex(token);
      const found = findEpisode(index, id);
      if (!found) throw new Error('Bu bölüm bulunamadı.');
      const ep = await loadEpisode(token, found.entry);
      if (!cancelled) setState({ kind: 'ok', ep, entry: found.entry, seriesTitle: found.seriesTitle });
    })().catch((e: unknown) => !cancelled && setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
  }, [token, id]);
  return state;
}

/** "Almania · Bölüm 1". The series name is German: in an uppercase label it must not get the Turkish dotted İ. */
export function EpisodeHeading({ seriesTitle, ep }: { seriesTitle: string; ep: EpisodeFile }) {
  return (
    <>
      <span lang="de">{seriesTitle}</span> · Bölüm {ep.episode}
    </>
  );
}

export function RudeBadge({ item }: { item: SeriesItem }) {
  if (!item.rude && !item.avoid) return null;
  return (
    <span className="ml-1.5 inline-flex gap-1 align-middle">
      {item.rude && (
        <span className="rounded-md bg-bad/10 px-1.5 py-0.5 text-[11px] font-semibold text-bad">{item.rude === 2 ? 'çok kaba' : 'kaba'}</span>
      )}
      {item.avoid && <span className="rounded-md bg-bad px-1.5 py-0.5 text-[11px] font-semibold text-white">kullanma</span>}
    </span>
  );
}

function ItemRow({ item, section }: { item: SeriesItem; section: SeriesSection }) {
  // The first section's extra is the line from the episode (German); the others are Turkish notes.
  const quote = section.extraLabel === 'Bölümdeki kullanım';
  return (
    <li className="flex items-start gap-2 border-b border-line py-2.5 last:border-b-0" data-testid="series-item">
      <div className="min-w-0 flex-1">
        <div>
          <b className="font-read text-[17px]" lang="de">
            {item.de}
          </b>
          <RudeBadge item={item} />
        </div>
        <div className="text-[15px]">{item.tr}</div>
        {item.extra && (
          <div className="mt-0.5 text-sm text-muted" lang={quote ? 'de' : 'tr'}>
            {quote ? <i>„{item.extra}“</i> : item.extra}
          </div>
        )}
      </div>
      {/* "(Pl.)", "(Ehrenmann, …)" are notes, not something to read aloud. */}
      <SpeakButton text={item.de.replace(/\s*\([^)]*\)/g, '')} className="size-9" />
    </li>
  );
}

/** One episode: practice on top, then the sections of Enes' list. */
export function SeriesEpisode({ token }: { token: string }) {
  const state = useEpisode(token);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const groupParam = params.get('grup');
  const group: PracticeGroup = isPracticeGroup(groupParam) ? groupParam : 'hepsi';
  const [query, setQuery] = useState('');
  const [now, setNow] = useState(Date.now());
  const ep = state.kind === 'ok' ? state.ep : null;

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000); // due counts move on while the screen is open
    return () => clearInterval(t);
  }, []);
  // A live query on this episode's rows: the counts are current after a practice.
  const cards = useLiveQuery(() => (ep ? episodeCards(ep, group) : undefined), [ep, group]);

  const q = fold(query);
  const hits = useMemo(
    () => (ep && q ? ep.sections.flatMap((s) => s.items.filter((i) => fold(`${i.de} ${i.tr}`).includes(q)).map((i) => ({ i, s }))) : []),
    [ep, q],
  );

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
  const episode = state.ep;

  const due = cards ? dueCounts(cards, now, SERIES_NEW_PER_SESSION, SERIES_MAX_REVIEWS) : null;
  const started = cards?.filter((c) => c.fsrs.state !== 0).length ?? 0;
  const nextDue = cards?.reduce((m, c) => (c.fsrs.state !== 0 && c.due > now ? Math.min(m, c.due) : m), Infinity) ?? Infinity;
  const tooFew = (cards?.filter(matchable).length ?? 0) < MATCH_MIN;
  const practice = (free: boolean) => navigate(`/dizi/${episode.id}/alistirma?grup=${group}${free ? '&serbest=1' : ''}`);

  return (
    <>
      <Link to="/dizi" className="text-sm text-muted">
        ← Dizi
      </Link>
      <div className="label mt-2">
        <EpisodeHeading seriesTitle={state.seriesTitle} ep={episode} />
      </div>
      <h1 className="mb-3 font-read text-[26px] font-semibold" lang="de">
        {episode.title}
      </h1>

      {state.entry.clips && (
        <Link to={`/dizi/${episode.id}/videolar`} className="btn-primary mb-3 block text-center">
          ▶ Videolar · {state.entry.clips.count} sahne
        </Link>
      )}

      <div className="card">
        <div className="label mb-2">Alıştırma</div>
        <div className="flex gap-1.5" role="group" aria-label="Alıştırmaya girecekler">
          {(Object.keys(PRACTICE_GROUPS) as PracticeGroup[]).map((g) => (
            <button
              key={g}
              className={`flex-1 rounded-[10px] border-2 px-1 py-2 text-[13px] font-semibold ${
                group === g ? 'border-accent bg-accent-soft text-accent' : 'border-line'
              }`}
              aria-pressed={group === g}
              onClick={() => setParams(g === 'hepsi' ? {} : { grup: g }, { replace: true })}
            >
              {PRACTICE_GROUPS[g].label}
            </button>
          ))}
        </div>
        {due && cards && (
          <p className="mt-2.5 text-center text-sm text-muted tabular-nums" data-testid="series-counts">
            {cards.length} madde · {started} çalışıldı · {due.learning + due.reviews} tekrar
          </p>
        )}
        <button className="btn-primary mt-2.5 w-full" disabled={!due || due.total === 0 || tooFew} onClick={() => practice(false)}>
          {!due ? 'Yükleniyor…' : tooFew ? 'En az 5 madde gerekli' : due.total ? `Alıştırmayı başlat · ${due.total}` : 'Şimdilik tekrar yok'}
        </button>
        <p className="mt-2 text-center text-xs text-muted">
          {due && due.total === 0 && Number.isFinite(nextDue)
            ? `Sıradaki tekrar ${formatInterval(nextDue - now)} sonra.`
            : `Her alıştırmada en fazla ${SERIES_NEW_PER_SESSION} yeni madde; bilmediklerin daha sık gelir.`}
        </p>
        <button className="btn mt-2.5 w-full" disabled={!cards || tooFew} onClick={() => practice(true)}>
          Serbest alıştır
        </button>
        <p className="mt-1.5 text-center text-xs text-muted">Bu bölümden iki tur. Vadesi gelmemiş maddelerin takvimi değişmez.</p>
      </div>

      <input
        className="field mt-4"
        type="search"
        placeholder="Bu bölümde ara"
        aria-label="Bu bölümde ara"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />

      {q ? (
        <ul className="card mt-2 py-0" aria-label="Arama sonuçları">
          {hits.length === 0 && <li className="py-3 text-muted">Bulunamadı.</li>}
          {hits.map(({ i, s }) => (
            <ItemRow key={`${s.id}/${i.id}`} item={i} section={s} />
          ))}
        </ul>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {episode.sections.map((s) => (
            <details key={s.id} className="card py-0" data-testid="series-section">
              <summary className="flex cursor-pointer items-center gap-2 py-3 font-semibold">
                <span className="flex-1">{s.title}</span>
                <span className="text-sm font-normal text-muted tabular-nums">{s.items.length}</span>
              </summary>
              {s.intro && <p className="mb-1 text-sm text-muted">{s.intro}</p>}
              <ul>
                {s.items.map((i) => (
                  <ItemRow key={i.id} item={i} section={s} />
                ))}
              </ul>
            </details>
          ))}
        </div>
      )}
    </>
  );
}
