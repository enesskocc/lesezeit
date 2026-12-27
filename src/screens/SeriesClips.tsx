import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { Link } from 'react-router-dom';
import type { ClipsFile, EpisodeEntry, EpisodeFile, SeriesClip } from '../../shared/series';
import { loadClips, loadClipVideo } from '../lib/series';
import { EpisodeHeading, RudeBadge, useEpisode } from './SeriesEpisode';

const SWIPE_PX = 60;
const LONG_LINE = 110; // characters; longer German lines get a smaller font to fit the screen

// The scene to go on with next time, per episode. By id, so it survives a longer scene list.
const placeKey = (episodeId: string) => `lesezeit:clip:${episodeId}`;
function savedPlace(episodeId: string, clips: SeriesClip[]): number {
  try {
    const id = localStorage.getItem(placeKey(episodeId));
    return Math.max(0, clips.findIndex((c) => c.id === id));
  } catch {
    return 0;
  }
}
function savePlace(episodeId: string, clipId: string | undefined) {
  try {
    if (clipId) localStorage.setItem(placeKey(episodeId), clipId);
    else localStorage.removeItem(placeKey(episodeId)); // finished: next time from the start
  } catch {
    // no storage: the feed simply starts at the first scene
  }
}

function Marked({ clip }: { clip: SeriesClip }) {
  const at = clip.de.indexOf(clip.mark);
  return (
    <>
      {clip.de.slice(0, at)}
      <mark className="rounded bg-amber-300 px-1 text-black">{clip.mark}</mark>
      {clip.de.slice(at + clip.mark.length)}
    </>
  );
}

/**
 * Scenes of one episode as a full-screen feed (Enes, 2026-12-27): the scene plays without subtitles,
 * then two Turkish choices, then the German line with the item marked. Swipe up / down to move.
 * Watching only: answers are not saved and never change a practice schedule; just the place is kept.
 */
function Feed({ token, ep, entry, clips }: { token: string; ep: EpisodeFile; entry: EpisodeEntry; clips: ClipsFile }) {
  const back = `/dizi/${ep.id}`;
  const total = clips.clips.length;
  const [index, setIndex] = useState(() => savedPlace(ep.id, clips.clips));
  const clip = clips.clips[index]; // undefined = the end screen
  const [answers, setAnswers] = useState<Record<string, boolean>>({}); // clip id → right?
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set()); // played to the end once
  const [status, setStatus] = useState<'loading' | 'ready' | 'tap' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [round, setRound] = useState(0);
  // One element for all scenes: iOS lets it play with sound again once the user has tapped it.
  const video = useRef<HTMLVideoElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => savePlace(ep.id, clip?.id), [ep.id, clip?.id]);

  const play = () => {
    const v = video.current;
    if (!v) return;
    v.currentTime = 0;
    v.play().then(
      () => setStatus('ready'),
      // Autoplay with sound needs a tap first; an interrupted play (next scene) needs nothing.
      (e: unknown) => e instanceof DOMException && e.name === 'NotAllowedError' && setStatus('tap'),
    );
  };

  useEffect(() => {
    const v = video.current;
    if (!v || !clip) {
      v?.pause();
      return;
    }
    let cancelled = false;
    let url: string | undefined;
    v.pause();
    setStatus('loading');
    loadClipVideo(token, entry, clip.id)
      .then((data) => {
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([data], { type: 'video/mp4' }));
        v.src = url;
        play();
        const next = clips.clips[index + 1];
        if (next) void loadClipVideo(token, entry, next.id).catch(() => {}); // ready before the swipe
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setMessage(e instanceof Error ? e.message : String(e));
        setStatus('error');
      });
    return () => {
      cancelled = true;
      if (!url) return;
      // Empty the player first: a revoked address would report an error on the next scene.
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
    };
  }, [token, entry, clips, clip, index, attempt]);

  const choices = useMemo(() => {
    if (!clip) return [];
    const both = [
      { text: clip.tr, right: true },
      { text: clip.wrong, right: false },
    ];
    return Math.random() < 0.5 ? both : both.reverse();
    // `round`: a new order when the scenes start over
  }, [clip, round]);

  const restart = () => {
    setAnswers({});
    setSeen(new Set());
    setRound((n) => n + 1);
    setIndex(0);
  };
  const go = (step: 1 | -1) => setIndex((i) => Math.min(total, Math.max(0, i + step)));
  const onTouchEnd = (e: TouchEvent) => {
    const from = touch.current;
    touch.current = null;
    const to = e.changedTouches[0];
    if (!from || !to) return;
    const dy = to.clientY - from.y;
    if (Math.abs(dy) < SWIPE_PX || Math.abs(dy) < Math.abs(to.clientX - from.x)) return;
    go(dy < 0 ? 1 : -1);
  };

  const answered = clip ? answers[clip.id] : undefined;
  const item = clip && ep.sections.flatMap((s) => s.items).find((i) => i.id === clip.item);
  const right = Object.values(answers).filter(Boolean).length;
  const button = 'rounded-xl border-2 px-4 py-3 text-[16px] leading-snug';

  return (
    <div
      className="fixed inset-0 z-30 flex justify-center overscroll-none bg-black text-white"
      data-testid="series-clips"
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchEnd={onTouchEnd}
    >
      <div className="flex w-full max-w-[480px] touch-none flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center gap-3 px-4 py-2">
          <Link to={back} aria-label="Kapat" className="-ml-2 flex size-11 items-center justify-center text-2xl">
            ✕
          </Link>
          <span className="flex-1 text-sm text-white/70">Bölüm {ep.episode} · Videolar</span>
          {clip && index > 0 && (
            <button onClick={restart} className="min-h-11 px-2 text-sm text-white/70 underline underline-offset-4">
              Başa dön
            </button>
          )}
          {clip && (
            <span className="text-sm text-white/70 tabular-nums" data-testid="clip-position">
              {index + 1}/{total}
            </span>
          )}
        </div>
        <div className="mx-4 h-1 overflow-hidden rounded-full bg-white/20" aria-hidden="true">
          <div className="h-full bg-white transition-[width] duration-300" style={{ width: `${(index / total) * 100}%` }} />
        </div>

        <div className={`relative mt-4 aspect-video w-full shrink-0 bg-neutral-900 ${clip ? '' : 'hidden'}`}>
          <video
            ref={video}
            playsInline
            preload="auto"
            className="size-full"
            onClick={play}
            onEnded={() => clip && setSeen((s) => new Set(s).add(clip.id))}
            onError={() => {
              setMessage('Bu sahne oynatılamadı.');
              setStatus('error');
            }}
          />
          {status === 'loading' && <p className="absolute inset-0 flex items-center justify-center text-white/70">Yükleniyor…</p>}
          {status === 'tap' && (
            <button aria-label="Sahneyi oynat" onClick={play} className="absolute inset-0 flex items-center justify-center bg-black/40">
              <span className="flex size-20 items-center justify-center rounded-full bg-white pl-1.5 text-4xl text-black">▶</span>
            </button>
          )}
        </div>

        {clip ? (
          <>
            <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pt-5">
              {status === 'error' ? (
                <div role="alert">
                  <p className="mb-3">{message}</p>
                  <button className={`${button} w-full border-white/40`} onClick={() => setAttempt((n) => n + 1)}>
                    Tekrar dene
                  </button>
                </div>
              ) : answered === undefined && !seen.has(clip.id) ? (
                <p className="text-center text-white/70">Altyazısız dinle. Sahne bitince iki seçenek çıkacak.</p>
              ) : (
                <>
                  {answered === undefined && <p className="text-center font-semibold">Ne dedi?</p>}
                  {choices.map((c) => {
                    if (answered && !c.right) return null; // answered right: the wrong text goes away
                    const look =
                      answered === undefined ? 'border-white/40 active:bg-white/10' : c.right ? 'border-green-400 bg-green-400/15' : 'border-red-400 bg-red-400/15';
                    return (
                      <button
                        key={c.text}
                        data-testid="clip-choice"
                        disabled={answered !== undefined}
                        className={`${button} w-full text-left ${look}`}
                        onClick={() => setAnswers((a) => ({ ...a, [clip.id]: c.right }))}
                      >
                        {/* The page cannot scroll (swipe = next scene): once answered, the wrong text gets one line. */}
                        <span className={answered !== undefined && !c.right ? 'line-clamp-1' : ''}>
                          {answered !== undefined && (c.right ? '✓ ' : '✗ ')}
                          {c.text}
                        </span>
                      </button>
                    );
                  })}
                  {answered !== undefined && (
                    <div role="status" className="mt-1">
                      <p className={`font-read leading-snug ${clip.de.length > LONG_LINE ? 'text-[17px]' : 'text-[20px]'}`} lang="de">
                        <Marked clip={clip} />
                      </p>
                      {item && (
                        <p className="mt-3 text-[15px] text-white/80">
                          <b lang="de">{item.de}</b>
                          <RudeBadge item={item} /> — {item.tr}
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="flex gap-2 px-4 pt-2 pb-4">
              <button className={`${button} flex-1 border-white/40`} disabled={status === 'loading'} onClick={play}>
                ↻ Tekrar izle
              </button>
              <button className={`${button} flex-1 border-white bg-white font-semibold text-black`} onClick={() => go(1)}>
                {answered === undefined ? 'Geç' : 'Sonraki'} ↑
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col justify-center gap-3 px-4 pb-10 text-center" data-testid="clips-summary">
            <h1 className="font-read text-[26px] font-semibold">Sahneler bitti</h1>
            <p className="mb-3 text-white/80 tabular-nums">
              {total} sahne · bu sefer {right} doğru · {Object.keys(answers).length - right} yanlış
            </p>
            <button
              className={`${button} border-white bg-white font-semibold text-black`}
              onClick={restart}
            >
              Baştan izle
            </button>
            <Link to={back} className={`${button} border-white/40`}>
              Bölüme dön
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

export function SeriesClips({ token }: { token: string }) {
  const state = useEpisode(token);
  const [clips, setClips] = useState<ClipsFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const entry = state.kind === 'ok' ? state.entry : null;
  useEffect(() => {
    if (!entry) return;
    let cancelled = false;
    loadClips(token, entry)
      .then((c) => !cancelled && setClips(c))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [token, entry]);

  const problem = state.kind === 'error' ? state.message : error;
  if (problem) {
    return (
      <>
        <Link to={state.kind === 'ok' ? `/dizi/${state.ep.id}` : '/dizi'} className="text-sm text-muted">
          ← {state.kind === 'ok' ? <EpisodeHeading seriesTitle={state.seriesTitle} ep={state.ep} /> : 'Dizi'}
        </Link>
        <p className="mt-3 text-bad" role="alert">
          {problem}
        </p>
      </>
    );
  }
  if (state.kind !== 'ok' || !clips) return <p className="text-muted">Yükleniyor…</p>;
  return <Feed token={token} ep={state.ep} entry={state.entry} clips={clips} />;
}
