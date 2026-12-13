<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { fly, scale } from 'svelte/transition';
  import type { HostState, ServerMessage } from '../../../shared/types.ts';
  import AnswerIcon from '../components/AnswerIcon.svelte';
  import Confetti from '../components/Confetti.svelte';
  import Countdown from '../components/Countdown.svelte';
  import Logo from '../components/Logo.svelte';
  import QrCode from '../components/QrCode.svelte';
  import Spinner from '../components/Spinner.svelte';
  import { download, fullscreenSupported, setKeepAwake, toggleFullscreen } from '../lib/device.ts';
  import { navigate } from '../lib/router.svelte.ts';
  import { GameSocket } from '../lib/socket.svelte.ts';
  import { lengthStep, longestAnswer } from '../lib/fit.ts';
  import { auth } from '../lib/auth.svelte.ts';

  let { pin, quizId }: { pin: string | null; quizId: string | null } = $props();

  let s = $state<HostState | null>(null);
  let deadline = $state<number | null>(null);
  let fatal = $state('');
  let notice = $state('');
  let socket = $state.raw<GameSocket | null>(null);
  let activePin: string | null = null;
  let isFullscreen = $state(false);
  let showAll = $state(false);
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  function onMessage(msg: ServerMessage) {
    switch (msg.t) {
      case 'host:created':
        activePin = msg.pin;
        navigate(`/host/${msg.pin}`, { replace: true });
        break;
      case 'host:state':
        s = msg.state;
        activePin = msg.state.pin;
        deadline = msg.state.remainingMs === null ? null : performance.now() + msg.state.remainingMs;
        break;
      case 'ended':
        navigate('/quizzes');
        break;
      case 'error':
        if (msg.code === 'unauthorized') navigate(`/login?next=${encodeURIComponent(location.pathname)}`, { replace: true });
        else if (!s) fatal = msg.message;
        else flash(msg.message);
        break;
    }
  }

  function flash(text: string) {
    notice = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (notice = ''), 4000);
  }

  function onOpen() {
    const target = activePin ?? pin;
    if (target) socket!.send({ t: 'host:attach', pin: target });
    else if (quizId) socket!.send({ t: 'host:create', quizId });
  }

  onMount(() => {
    // Hosting requires an account; the login is checked via the cookie when the socket connects
    void auth.require().then((ok) => {
      if (ok) socket = new GameSocket(onMessage, onOpen);
    });
    setKeepAwake(true);
    const onFs = () => (isFullscreen = !!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  });

  onDestroy(() => {
    socket?.close();
    setKeepAwake(false);
    clearTimeout(noticeTimer);
  });

  const send = (msg: Parameters<GameSocket['send']>[0]) => {
    if (!socket?.send(msg)) flash('Keine Verbindung – versuche erneut…');
  };

  // ----------------------------------------------------------- Actions
  const primary = $derived.by(() => {
    if (!s) return null;
    switch (s.phase) {
      case 'lobby':
        return { label: 'Spiel starten', disabled: s.players.length === 0, run: () => send({ t: 'host:start' }) };
      case 'intro':
        return { label: 'Los!', disabled: false, run: () => send({ t: 'host:skip' }) };
      case 'question':
        return { label: 'Zeit stoppen', disabled: false, run: () => send({ t: 'host:skip' }) };
      case 'reveal':
        return {
          label: s.question && s.question.index >= s.questionCount - 1 ? 'Endstand zeigen' : 'Zwischenstand',
          disabled: false,
          run: () => send({ t: 'host:next' }),
        };
      case 'leaderboard':
        return { label: 'Nächste Frage', disabled: false, run: () => send({ t: 'host:next' }) };
      default:
        return null;
    }
  });

  function onKey(e: KeyboardEvent) {
    const el = e.target as HTMLElement;
    if (el.closest('input, textarea, select, button, a, [contenteditable]')) return;
    if ([' ', 'Enter', 'ArrowRight', 'PageDown'].includes(e.key) && primary && !primary.disabled) {
      e.preventDefault();
      primary.run();
    } else if (e.key === 'f' && fullscreenSupported()) {
      void toggleFullscreen();
    }
  }

  function kick(id: string, name: string) {
    if (confirm(`${name} aus dem Spiel entfernen?`)) send({ t: 'host:kick', playerId: id });
  }

  function end() {
    if (s?.phase !== 'podium' && !confirm('Spiel wirklich beenden? Alle Spieler werden getrennt.')) return;
    send({ t: 'host:end' });
    navigate('/quizzes');
  }

  function exportCsv() {
    if (!s) return;
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [['Rang', 'Name', 'Punkte'], ...s.leaderboard.map((r) => [r.rank, r.name, r.score])];
    const csv = '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n');
    const date = new Date().toISOString().slice(0, 10);
    download(`${s.quizTitle.replace(/[^\p{L}\p{N}_-]+/gu, '_')}_${date}.csv`, csv, 'text/csv;charset=utf-8');
  }

  // ----------------------------------------------------------- View
  const joinHost = $derived(s ? new URL(s.joinUrl).host : '');
  const pinPretty = $derived(s ? `${s.pin.slice(0, 3)} ${s.pin.slice(3)}` : '');
  const maxCount = $derived(Math.max(1, ...(s?.counts ?? [0])));
  const connected = $derived(s?.players.filter((p) => p.connected).length ?? 0);
  const podium = $derived(s?.phase === 'podium' ? s.leaderboard.slice(0, 3) : []);
  const pts = (n: number) => n.toLocaleString('de-CH');
</script>

<svelte:window onkeydown={onKey} />

<div class="host phase-{s?.phase ?? 'loading'}">
  {#if fatal}
    <main class="center-screen">
      <div class="stack centered">
        <h1>{fatal}</h1>
        <a class="btn btn-primary" href="/quizzes">Zu meinen Quizzen</a>
      </div>
    </main>
  {:else if !s}
    <main class="center-screen"><Spinner label="Spiel wird vorbereitet…" /></main>
  {:else}
    <header class="hbar">
      <Logo size="sm" />
      {#if s.phase !== 'lobby'}
        <span class="chip">PIN <strong>{s.pin}</strong></span>
      {/if}
      {#if s.question && s.phase !== 'podium'}
        <span class="chip">Frage {s.question.index + 1}/{s.questionCount}</span>
      {/if}
      <span class="spacer"></span>
      <span class="chip" title="{connected} verbunden">👥 {s.players.length}</span>
      {#if socket?.status === 'reconnecting'}
        <span class="chip warn">Verbindung…</span>
      {/if}
      {#if fullscreenSupported()}
        <button class="btn btn-sm btn-ghost" onclick={toggleFullscreen} title="Vollbild (F)">
          {isFullscreen ? '⤡' : '⤢'}<span class="sr-only">Vollbild</span>
        </button>
      {/if}
      <button class="btn btn-sm btn-ghost" onclick={end}>Beenden</button>
    </header>

    {#if notice}<div class="notice" role="alert" transition:fly={{ y: -20 }}>{notice}</div>{/if}

    <main class="stage">
      {#if s.phase === 'lobby'}
        <section class="lobby">
          <div class="join card">
            <div class="join-text">
              <p class="join-label">Mitspielen auf</p>
              <p class="join-url">{joinHost}</p>
              <p class="join-label">mit der Spiel-PIN</p>
              <p class="pin" aria-label="PIN {s.pin.split('').join(' ')}">{pinPretty}</p>
            </div>
            <div class="qr">
              <QrCode value={s.joinUrl} label="QR-Code zum Beitreten" />
            </div>
          </div>

          <div class="players-head">
            <h2>{s.quizTitle}</h2>
            <div class="row">
              <span class="count"><strong>{s.players.length}</strong> {s.players.length === 1 ? 'Spieler' : 'Spieler'}</span>
              <button class="btn btn-sm" onclick={() => send({ t: 'host:lock', locked: !s!.locked })}>
                {s.locked ? '🔒 Gesperrt' : '🔓 Offen'}
              </button>
            </div>
          </div>
          {#if s.players.length === 0}
            <p class="waiting muted">Warte auf Spieler…</p>
          {:else}
            <ul class="players">
              {#each s.players as p (p.id)}
                <li in:scale={{ start: 0.6, duration: 250 }}>
                  <button class="player" class:off={!p.connected} onclick={() => kick(p.id, p.name)} title="Klicken zum Entfernen">
                    {p.name}
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {:else if s.phase === 'intro' && s.question}
        <section class="intro">
          <span class="badge big-badge">Frage {s.question.index + 1} von {s.questionCount}</span>
          <h1 class="intro-text t{lengthStep(s.question.text.length, [60, 130, 210])}">{s.question.text}</h1>
          <div class="row badges">
            {#if s.question.points === 2}<span class="badge badge-warn big-badge">⚡ Doppelte Punkte</span>{/if}
            {#if s.question.points === 0}<span class="badge big-badge">Ohne Punkte</span>{/if}
            {#if s.question.type === 'multi'}<span class="badge big-badge">Mehrere richtige Antworten</span>{/if}
          </div>
          {#key s.question.index}
            <div class="ready" style:animation-duration="{s.remainingMs ?? 0}ms"></div>
          {/key}
        </section>
      {:else if (s.phase === 'question' || s.phase === 'reveal') && s.question}
        {@const q = s.question}
        <section class="question">
          <h1 class="qtext t{lengthStep(q.text.length, [60, 130, 210])}">{q.text}</h1>
          <div class="middle">
            <div class="side">
              {#if s.phase === 'question'}
                <Countdown {deadline} total={q.timeLimit} size="lg" />
              {/if}
            </div>
            <div class="center">
              {#if s.phase === 'reveal' && s.counts}
                <div class="chart" role="img" aria-label="Antwortverteilung">
                  {#each s.counts as count, i (i)}
                    <div class="col c{i}" class:right={s.correct?.includes(i)}>
                      <span class="col-count">{count}{s.correct?.includes(i) ? ' ✓' : ''}</span>
                      <span class="col-bar" style:height="{(count / maxCount) * 100}%"></span>
                      <span class="col-icon"><AnswerIcon index={i} size="1.2em" /></span>
                    </div>
                  {/each}
                </div>
              {:else if q.image}
                <img class="qimg" src="/media/{q.image}" alt="" />
              {:else}
                <div class="deco" aria-hidden="true"><Logo size="lg" /></div>
              {/if}
            </div>
            <div class="side">
              {#if s.phase === 'question'}
                <div class="answered">
                  <strong>{s.answeredCount}</strong>
                  <span>{s.answeredCount === 1 ? 'Antwort' : 'Antworten'}</span>
                </div>
              {/if}
            </div>
          </div>
          <div class="tiles n{q.answers.length} a{lengthStep(longestAnswer(q.answers), [24, 60])}">
            {#each q.answers as text, i (i)}
              <div
                class="tile c{i}"
                class:dim={s.phase === 'reveal' && !s.correct?.includes(i)}
                class:right={s.phase === 'reveal' && s.correct?.includes(i)}
              >
                <AnswerIcon index={i} size="1.4em" />
                <span>{text}</span>
                {#if s.phase === 'reveal' && s.correct?.includes(i)}<span class="tick" aria-label="richtig">✓</span>{/if}
              </div>
            {/each}
          </div>
        </section>
      {:else if s.phase === 'leaderboard'}
        <section class="board">
          <h1>Zwischenstand</h1>
          <ol class="ranking">
            {#each s.leaderboard as r, i (r.id)}
              {@const moved = r.prevRank !== null ? r.prevRank - r.rank : 0}
              <li in:fly={{ x: -60, delay: i * 90, duration: 350 }}>
                <span class="r-rank">{r.rank}</span>
                <span class="r-name">{r.name}</span>
                {#if moved > 0}<span class="r-move up" title="{moved} Plätze gewonnen">▲ {moved}</span>{/if}
                {#if r.gained > 0}<span class="r-gain">+{pts(r.gained)}</span>{/if}
                <span class="r-score">{pts(r.score)}</span>
              </li>
            {/each}
          </ol>
        </section>
      {:else if s.phase === 'podium'}
        <section class="podium-wrap">
          <Confetti />
          <h1>{s.quizTitle}</h1>
          <div class="podium">
            {#each [1, 0, 2] as place (place)}
              {@const r = podium[place]}
              <div class="step p{place + 1}">
                {#if r}
                  <div class="winner" in:fly={{ y: 40, delay: (2 - place) * 700 + 300, duration: 500 }}>
                    <span class="w-medal" aria-hidden="true">{['🥇', '🥈', '🥉'][place]}</span>
                    <span class="w-name">{r.name}</span>
                    <span class="w-score">{pts(r.score)}</span>
                  </div>
                {/if}
                <div class="block"><span>{place + 1}</span></div>
              </div>
            {/each}
          </div>
          <div class="podium-actions">
            <button class="btn" onclick={() => (showAll = !showAll)} aria-expanded={showAll}>
              {showAll ? 'Rangliste ausblenden' : 'Alle Ergebnisse'}
            </button>
            <button class="btn" onclick={exportCsv}>CSV herunterladen</button>
            <button class="btn btn-primary" onclick={end}>Fertig</button>
          </div>
          {#if showAll}
            <ol class="ranking full" transition:fly={{ y: 20 }}>
              {#each s.leaderboard as r (r.id)}
                <li>
                  <span class="r-rank">{r.rank}</span>
                  <span class="r-name">{r.name}</span>
                  <span class="r-score">{pts(r.score)}</span>
                </li>
              {/each}
            </ol>
          {/if}
        </section>
      {/if}
    </main>

    {#if primary}
      <footer class="hfoot">
        {#if s.phase === 'lobby'}
          <span class="muted hint">Tipp: Leertaste = weiter · F = Vollbild</span>
        {/if}
        <button class="btn btn-primary btn-lg" onclick={primary.run} disabled={primary.disabled}>
          {primary.label} →
        </button>
      </footer>
    {/if}
  {/if}
</div>

<style>
  .host {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 100dvh;
    --gap: clamp(0.75rem, 2vmin, 1.5rem);
  }

  .hbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
    padding: calc(0.5rem + var(--safe-top)) calc(1rem + var(--safe-right)) 0.5rem calc(1rem + var(--safe-left));
    background: rgb(0 0 0 / 0.25);
  }
  .spacer {
    flex: 1;
  }
  .chip {
    padding: 0.25em 0.75em;
    border-radius: 999px;
    background: var(--surface-2);
    font-weight: 700;
    font-size: 0.95rem;
    white-space: nowrap;
  }
  .chip.warn {
    background: var(--warn);
    color: #111;
  }
  .notice {
    position: fixed;
    top: 4rem;
    left: 50%;
    translate: -50% 0;
    z-index: 50;
    padding: 0.75rem 1.25rem;
    border-radius: 12px;
    background: var(--bad);
    font-weight: 700;
    box-shadow: var(--shadow);
  }

  .stage {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: var(--gap) calc(var(--gap) + var(--safe-right)) var(--gap) calc(var(--gap) + var(--safe-left));
  }

  /* Stays visible at the bottom, even when the content scrolls on small screens */
  .hfoot {
    position: sticky;
    bottom: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 1rem;
    padding: 0.5rem calc(var(--gap) + var(--safe-right)) calc(var(--gap) + var(--safe-bottom)) var(--gap);
    background: linear-gradient(to top, var(--bg) 55%, transparent);
  }
  .hint {
    font-size: 0.85rem;
  }

  /* ------------------------------------------------------------- Lobby */
  .lobby {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    width: 100%;
    max-width: 1400px;
    margin: 0 auto;
  }
  .join {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--gap);
    padding: clamp(1rem, 3vmin, 2rem) clamp(1.25rem, 4vmin, 3rem);
    background: linear-gradient(135deg, rgb(255 255 255 / 0.1), rgb(255 255 255 / 0.04));
  }
  .join-text p {
    margin: 0;
  }
  .join-label {
    color: var(--muted);
    font-weight: 700;
    font-size: clamp(1rem, 2.4vmin, 1.5rem);
  }
  .join-url {
    font-weight: 900;
    font-size: clamp(1.4rem, 4.5vmin, 3rem);
    margin-bottom: 0.4em !important;
    overflow-wrap: anywhere;
  }
  .pin {
    font-weight: 900;
    font-size: clamp(3rem, 13vmin, 9rem);
    line-height: 1;
    letter-spacing: 0.04em;
    font-variant-numeric: tabular-nums;
    color: var(--accent);
  }
  .qr {
    flex: none;
    width: clamp(130px, 26vmin, 300px);
    padding: 0.4rem;
    background: #fff;
    border-radius: 16px;
  }
  .players-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .players-head h2 {
    margin: 0;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: clamp(1.2rem, 3vmin, 2rem);
  }
  .count {
    font-size: 1.1rem;
  }
  .count strong {
    font-size: 1.5rem;
  }
  .waiting {
    text-align: center;
    font-size: clamp(1.1rem, 3vmin, 1.8rem);
    padding: 2rem 0;
    animation: breathe 2s ease-in-out infinite;
  }
  .players {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    justify-content: center;
  }
  .player {
    padding: 0.5em 1em;
    border: 0;
    border-radius: 12px;
    background: var(--surface-2);
    font-weight: 800;
    font-size: clamp(1rem, 2.4vmin, 1.5rem);
    cursor: pointer;
    transition: background-color 0.15s;
  }
  .player:hover {
    background: var(--bad);
    text-decoration: line-through;
  }
  .player.off {
    opacity: 0.45;
  }

  /* ------------------------------------------------------------- Intro */
  .intro {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--gap);
    text-align: center;
    max-width: 1300px;
    margin: 0 auto;
  }
  .intro-text {
    font-size: clamp(1.8rem, 6.5vmin, 5rem);
    margin: 0;
    overflow-wrap: anywhere;
    hyphens: auto;
    animation: zoom 0.5s cubic-bezier(0.2, 1.3, 0.4, 1);
  }
  .intro-text.t1 {
    font-size: clamp(1.5rem, 5vmin, 4rem);
  }
  .intro-text.t2 {
    font-size: clamp(1.3rem, 4vmin, 3.2rem);
  }
  .intro-text.t3 {
    font-size: clamp(1.15rem, 3.3vmin, 2.6rem);
  }
  .big-badge {
    font-size: clamp(0.9rem, 2.2vmin, 1.4rem);
    padding: 0.35em 0.9em;
  }
  .badges {
    flex-wrap: wrap;
    justify-content: center;
  }
  .ready {
    width: min(80%, 600px);
    height: 12px;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent) 0 0) no-repeat var(--surface-2);
    background-size: 0% 100%;
    animation: fill linear forwards;
  }

  /* ---------------------------------------------------- Question & reveal */
  .question {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: var(--gap);
    min-height: 0;
  }
  .qtext {
    margin: 0;
    padding: clamp(0.75rem, 2vmin, 1.25rem) clamp(1rem, 3vmin, 2rem);
    border-radius: var(--radius);
    background: #fff;
    color: #111;
    text-align: center;
    font-size: clamp(1.3rem, 4.2vmin, 3.2rem);
    overflow-wrap: anywhere;
    hyphens: auto;
    box-shadow: var(--shadow);
  }
  /* Shrink long questions so that question + answers fit on the screen */
  .qtext.t1 {
    font-size: clamp(1.15rem, 3.4vmin, 2.6rem);
  }
  .qtext.t2 {
    font-size: clamp(1.05rem, 2.8vmin, 2.8rem);
  }
  .qtext.t3 {
    font-size: clamp(0.95rem, 2.4vmin, 2.4rem);
  }
  .middle {
    display: grid;
    grid-template-columns: minmax(80px, 1fr) minmax(0, 4fr) minmax(80px, 1fr);
    align-items: center;
    gap: var(--gap);
    min-height: 0;
  }
  .side {
    display: flex;
    justify-content: center;
  }
  .center {
    height: 100%;
    min-height: 0;
    display: grid;
    place-items: center;
  }
  .qimg {
    max-height: 100%;
    max-width: 100%;
    min-height: 0;
    object-fit: contain;
    border-radius: var(--radius);
  }
  .deco {
    opacity: 0.15;
  }
  .answered {
    display: flex;
    flex-direction: column;
    align-items: center;
    font-weight: 700;
    font-size: clamp(0.9rem, 2vmin, 1.3rem);
  }
  .answered strong {
    font-size: clamp(2rem, 7vmin, 5rem);
    line-height: 1;
  }

  .chart {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    gap: clamp(0.5rem, 2vmin, 1.5rem);
    width: min(100%, 700px);
    height: 100%;
    min-height: 90px;
  }
  .col {
    flex: 1;
    max-width: 140px;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-end;
    gap: 0.3rem;
    text-align: center;
  }
  .col-count {
    font-weight: 900;
    font-size: clamp(1rem, 3vmin, 2rem);
  }
  .col-bar {
    min-height: 6px;
    border-radius: 10px 10px 0 0;
    background: var(--c);
    animation: grow 0.6s cubic-bezier(0.2, 1, 0.3, 1);
    transform-origin: bottom;
  }
  .col:not(.right) .col-bar,
  .col:not(.right) .col-icon {
    opacity: 0.4;
  }
  .col-icon {
    display: grid;
    place-items: center;
    padding: 0.3rem;
    border-radius: 0 0 10px 10px;
    background: var(--c);
  }

  .tiles {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: clamp(0.5rem, 1.5vmin, 1rem);
  }
  .tiles.n3 .tile:last-child {
    grid-column: 1 / -1;
  }
  .tile {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.75em;
    min-height: clamp(52px, 11vmin, 130px);
    padding: 0.45em 1em;
    border-radius: var(--radius);
    background: var(--c);
    color: #fff;
    font-weight: 800;
    font-size: clamp(1.05rem, 3.2vmin, 2.3rem);
    line-height: 1.2;
    overflow-wrap: anywhere;
    hyphens: auto;
    box-shadow: 0 6px 0 rgb(0 0 0 / 0.3);
    transition:
      opacity 0.4s,
      filter 0.4s;
  }
  /* Shrink long answers */
  .tiles.a1 .tile {
    font-size: clamp(0.95rem, 2.6vmin, 1.9rem);
  }
  .tiles.a2 .tile {
    font-size: clamp(0.9rem, 2.1vmin, 1.5rem);
  }
  .tile :global(svg) {
    flex: none;
  }
  .tile span:not(.tick) {
    flex: 1;
  }
  .tile.dim {
    opacity: 0.3;
    filter: saturate(0.4);
  }
  .tile.right {
    animation: pulse-in 0.6s ease;
  }
  .tick {
    flex: none;
    display: grid;
    place-items: center;
    width: 1.6em;
    height: 1.6em;
    border-radius: 50%;
    background: #fff;
    color: var(--good);
    font-size: 0.85em;
  }

  /* --------------------------------------------------------- Leaderboard */
  .board {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--gap);
    width: 100%;
    max-width: 1000px;
    margin: 0 auto;
  }
  .board h1 {
    font-size: clamp(1.8rem, 6vmin, 4rem);
    margin: 0;
  }
  .ranking {
    list-style: none;
    margin: 0;
    padding: 0;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: clamp(0.4rem, 1.2vmin, 0.8rem);
  }
  .ranking li {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: clamp(0.6rem, 1.8vmin, 1.1rem) clamp(0.9rem, 2.5vmin, 1.6rem);
    border-radius: var(--radius);
    background: var(--surface-2);
    font-weight: 800;
    font-size: clamp(1.1rem, 3.2vmin, 2.2rem);
  }
  .ranking li:first-child {
    background: var(--accent);
    color: var(--accent-ink);
  }
  .r-rank {
    width: 1.8em;
    text-align: center;
    opacity: 0.8;
  }
  .r-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .r-move {
    font-size: 0.7em;
    color: var(--good-2);
  }
  li:first-child .r-move {
    color: #166534;
  }
  .r-gain {
    font-size: 0.7em;
    opacity: 0.75;
  }
  .r-score {
    font-variant-numeric: tabular-nums;
  }

  /* --------------------------------------------------------------- Podium */
  .podium-wrap {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--gap);
    width: 100%;
    max-width: 1100px;
    margin: 0 auto;
  }
  .podium-wrap h1 {
    margin: 0;
    font-size: clamp(1.3rem, 5vmin, 3.2rem);
    text-align: center;
    /* Limit long titles to two lines */
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .podium {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    align-items: end;
    gap: clamp(0.5rem, 2vmin, 1.5rem);
    width: 100%;
    min-height: min(260px, 45dvh);
  }
  .step {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.5rem;
    height: 100%;
    justify-content: flex-end;
  }
  .winner {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    font-weight: 800;
  }
  .w-medal {
    font-size: clamp(2.4rem, 9vmin, 6rem);
    line-height: 1;
  }
  .w-name {
    max-width: 100%;
    font-size: clamp(0.95rem, 3.6vmin, 2.4rem);
    overflow-wrap: anywhere;
    hyphens: auto;
  }
  .w-score {
    color: var(--muted);
    font-size: clamp(0.9rem, 2.4vmin, 1.5rem);
  }
  .block {
    display: grid;
    place-items: start center;
    padding-top: 0.5rem;
    border-radius: var(--radius) var(--radius) 0 0;
    font-size: clamp(2rem, 8vmin, 5rem);
    font-weight: 900;
    color: rgb(255 255 255 / 0.9);
    box-shadow: inset 0 6px 0 rgb(255 255 255 / 0.2);
  }
  .p1 .block {
    height: clamp(110px, 26vmin, 300px);
    background: linear-gradient(180deg, #eab308, #a16207);
  }
  .p2 .block {
    height: clamp(80px, 18vmin, 210px);
    background: linear-gradient(180deg, #94a3b8, #475569);
  }
  .p3 .block {
    height: clamp(60px, 13vmin, 150px);
    background: linear-gradient(180deg, #d97706, #92400e);
  }
  .podium-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
    position: relative;
    z-index: 2;
  }
  .ranking.full {
    max-width: 700px;
    position: relative;
    z-index: 2;
  }
  .ranking.full li {
    font-size: 1.1rem;
  }

  /* --------------------------------------------- Small screens (phones) */
  @media (max-width: 640px) {
    .join {
      flex-direction: column;
      text-align: center;
    }
    .qr {
      width: min(60vw, 220px);
    }
    .middle {
      grid-template-columns: auto minmax(0, 1fr) auto;
    }
    .tiles {
      grid-template-columns: minmax(0, 1fr);
    }
    .tiles.n3 .tile:last-child {
      grid-column: auto;
    }
    .hfoot .btn {
      width: 100%;
    }
    .hint {
      display: none;
    }
  }

  /* ------------------------------- Short screens (phones in landscape, small laptops) */
  @media (max-height: 560px) {
    .host {
      --gap: 0.5rem;
    }
    .hbar {
      padding-block: calc(0.3rem + var(--safe-top)) 0.3rem;
    }
    .qtext {
      padding: 0.4rem 0.8rem;
    }
    .deco {
      display: none;
    }
    /* On very short screens the answers take priority over the image */
    .qimg {
      display: none;
    }
    .ranking li {
      padding: 0.35rem 0.8rem;
    }
    .board h1,
    .podium-wrap h1 {
      font-size: 1.4rem;
    }
    .w-medal {
      font-size: 2rem;
    }
    .hfoot .btn-lg {
      min-height: 44px;
      padding: 0.5em 1.1em;
      font-size: 1rem;
    }
  }
  /* Phone in landscape: keep answers in two columns, side columns narrow */
  @media (max-width: 640px) and (orientation: landscape) {
    .tiles {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
  }

  @keyframes fill {
    to {
      background-size: 100% 100%;
    }
  }
  @keyframes grow {
    from {
      transform: scaleY(0);
    }
  }
  @keyframes zoom {
    from {
      opacity: 0;
      transform: scale(0.85);
    }
  }
  @keyframes pulse-in {
    40% {
      transform: scale(1.03);
    }
  }
  @keyframes breathe {
    50% {
      opacity: 0.5;
    }
  }
</style>
