import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SeriesIndex } from '../../shared/series';
import { db } from '../lib/db';
import { loadSeriesIndex } from '../lib/series';

type State = { kind: 'loading' } | { kind: 'ok'; index: SeriesIndex; offline: boolean } | { kind: 'error'; message: string };

/** "Dizi" tab (Enes, 2026-12-21): the series and their episodes. Separate from the reading texts. */
export function Series({ token }: { token: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  // Per episode: items answered at least once, and of those the ones due now.
  const progress = useLiveQuery(async () => {
    const now = Date.now();
    const out = new Map<string, { started: number; due: number }>();
    await db.seriesCards.each((r) => {
      const p = out.get(r.episodeId) ?? { started: 0, due: 0 };
      p.started++;
      if (r.due <= now) p.due++;
      out.set(r.episodeId, p);
    });
    return out;
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadSeriesIndex(token)
      .then((r) => !cancelled && setState({ kind: 'ok', ...r }))
      .catch((e: unknown) => !cancelled && setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <>
      <h1 className="mb-3 font-read text-[26px] font-semibold">Dizi</h1>
      {state.kind === 'loading' && <p className="text-muted">Yükleniyor…</p>}
      {state.kind === 'error' && (
        <p className="text-bad" role="alert">
          {state.message}
        </p>
      )}
      {state.kind === 'ok' && (
        <>
          {state.offline && <p className="mb-3 text-sm text-muted">İnternet yok: telefondaki liste gösteriliyor.</p>}
          {state.index.series.length === 0 && <p className="card text-muted">Henüz dizi bölümü yok.</p>}
          {state.index.series.map((s) => (
            <section key={s.id} className="mb-5" aria-label={s.title}>
              <h2 className="label mb-2" lang="de">
                {s.title}
              </h2>
              <ul className="flex flex-col gap-2">
                {s.episodes.map((e) => {
                  const p = progress?.get(e.id);
                  return (
                    <li key={e.id}>
                      <Link to={`/dizi/${e.id}`} className="card flex items-center gap-3 py-3">
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold">
                            {s.episodes.some((x) => x.season !== e.season) && `${e.season}. sezon · `}Bölüm {e.episode}:{' '}
                            <span lang="de">„{e.title}“</span>
                          </span>
                          <span className="flex flex-wrap gap-x-2.5 text-[12.5px] text-muted tabular-nums">
                            <span>{e.items} madde</span>
                            {p ? <span>{p.started} çalışıldı</span> : <span>henüz başlanmadı</span>}
                            {p && p.due > 0 && <span className="font-semibold text-accent">{p.due} tekrar bekliyor</span>}
                          </span>
                        </span>
                        <span aria-hidden="true" className="text-xl text-muted">
                          ›
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}
    </>
  );
}
