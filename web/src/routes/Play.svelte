<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import AnswerIcon from '../components/AnswerIcon.svelte';
  import Countdown from '../components/Countdown.svelte';
  import Logo from '../components/Logo.svelte';
  import Spinner from '../components/Spinner.svelte';
  import { setKeepAwake, vibrate } from '../lib/device.ts';
  import { player } from '../lib/player.svelte.ts';
  import { navigate } from '../lib/router.svelte.ts';
  import { lengthStep, longestAnswer } from '../lib/fit.ts';

  const s = $derived(player.state);
  const q = $derived(s?.question ?? null);

  // Local selection (multi-select) and instant feedback on tap
  let selected = $state<number[]>([]);
  let sentFor = $state<number | null>(null);

  onMount(() => {
    if (player.status === 'idle' && !player.resume()) navigate('/', { replace: true });
    setKeepAwake(true);
  });
  onDestroy(() => setKeepAwake(false));

  // New question → reset the selection
  let lastQuestion = -1;
  $effect(() => {
    const idx = q?.index ?? -1;
    if (idx !== lastQuestion) {
      lastQuestion = idx;
      selected = [];
      sentFor = null;
    }
  });

  // Haptic feedback on reveal
  let lastReveal = -1;
  $effect(() => {
    if (s?.phase === 'reveal' && s.result && q && q.index !== lastReveal) {
      lastReveal = q.index;
      vibrate(s.result.correct ? [30, 50, 30] : 180);
    }
  });

  const answered = $derived(s?.myChoices != null || (q !== null && sentFor === q.index));
  const myChoices = $derived(s?.myChoices ?? (sentFor === q?.index ? selected : []));

  function choose(i: number) {
    if (!q || answered || s?.phase !== 'question') return;
    if (q.type === 'multi') {
      selected = selected.includes(i) ? selected.filter((x) => x !== i) : [...selected, i];
      vibrate(10);
      return;
    }
    selected = [i];
    submit();
  }

  function submit() {
    if (!q || selected.length === 0) return;
    sentFor = q.index;
    vibrate(20);
    player.answer([...selected].sort((a, b) => a - b));
  }

  function leave() {
    if (confirm('Willst du das Spiel wirklich verlassen? Deine Punkte gehen verloren.')) {
      player.leave();
      navigate('/');
    }
  }

  const medal = (rank: number) => (rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '');
  const pts = (n: number) => n.toLocaleString('de-CH');
</script>

<div class="play" class:good={s?.phase === 'reveal' && s.result?.correct} class:bad={s?.phase === 'reveal' && s.result && !s.result.correct}>
  {#if s && player.status === 'playing'}
    <header class="bar">
      <span class="name">{s.name}</span>
      {#if q && (s.phase === 'intro' || s.phase === 'question')}
        <span class="progress">{q.index + 1} / {s.questionCount}</span>
      {/if}
      <span class="score" aria-label="Punkte">{pts(s.score)}</span>
    </header>
  {/if}

  {#if player.connection === 'reconnecting'}
    <div class="offline" role="status">Verbindung unterbrochen – verbinde neu…</div>
  {/if}

  <main class="stage">
    {#if player.status === 'kicked'}
      <div class="message">
        <div class="emoji" aria-hidden="true">🚪</div>
        <h1>Du wurdest aus dem Spiel entfernt.</h1>
        <a class="btn btn-primary btn-lg" href="/">Zur Startseite</a>
      </div>
    {:else if player.status === 'lost'}
      <div class="message">
        <div class="emoji" aria-hidden="true">🔍</div>
        <h1>Dieses Spiel gibt es nicht mehr.</h1>
        <a class="btn btn-primary btn-lg" href="/">Neues Spiel beitreten</a>
      </div>
    {:else if player.status === 'ended' && s?.phase !== 'podium'}
      <div class="message">
        <Logo />
        <h1>Das Spiel wurde beendet.</h1>
        <p class="muted">Danke fürs Mitspielen!</p>
        <a class="btn btn-primary btn-lg" href="/">Zur Startseite</a>
      </div>
    {:else if !s}
      <div class="message">
        <Spinner />
        <p class="muted">Verbinde…</p>
      </div>
    {:else if s.phase === 'lobby'}
      <div class="message">
        <div class="check" aria-hidden="true">✓</div>
        <h1>Du bist dabei!</h1>
        <p class="lead">Siehst du deinen Namen auf dem Bildschirm?</p>
        <p class="muted waiting">Warte, bis das Spiel startet<span class="dots"><i>.</i><i>.</i><i>.</i></span></p>
        <button class="btn btn-ghost btn-sm leave" onclick={leave}>Spiel verlassen</button>
      </div>
    {:else if s.phase === 'intro' && q}
      <div class="message intro">
        <span class="badge">Frage {q.index + 1} von {s.questionCount}</span>
        <h1 class="qtext">{q.text}</h1>
        {#if q.points === 2}<span class="badge badge-warn">Doppelte Punkte!</span>{/if}
        {#if q.points === 0}<span class="badge">Ohne Punkte</span>{/if}
        {#if q.type === 'multi'}<span class="badge">Mehrere Antworten möglich</span>{/if}
        {#key q.index}
          <div class="ready" style:animation-duration="{s.remainingMs ?? 0}ms"></div>
        {/key}
      </div>
    {:else if s.phase === 'question' && q}
      {#if answered}
        <div class="message">
          <div class="chosen">
            {#each myChoices as c (c)}
              <span class="mini c{c}"><AnswerIcon index={c} size="1.6em" /></span>
            {/each}
          </div>
          <h1>Antwort gesendet!</h1>
          <p class="muted">Mal sehen, ob’s stimmt…</p>
          {#if player.error}<p class="error-text">{player.error.message}</p>{/if}
        </div>
      {:else}
        <div class="question">
          <div class="qhead">
            <p class="qtext small t{lengthStep(q.text.length, [80, 160])}">{q.text}</p>
            <Countdown deadline={player.deadline} total={q.timeLimit} size="sm" />
          </div>
          {#if q.image}
            <img class="qimg" src="/media/{q.image}" alt="" />
          {/if}
          {#if q.type === 'multi'}
            <p class="hint">Wähle alle richtigen Antworten</p>
          {/if}
          <div class="answers n{q.answers.length}" class:list={longestAnswer(q.answers) > 28} role="group" aria-label="Antworten">
            {#each q.answers as text, i (i)}
              <button
                class="tile c{i}"
                class:on={selected.includes(i)}
                aria-pressed={q.type === 'multi' ? selected.includes(i) : undefined}
                onclick={() => choose(i)}
              >
                <AnswerIcon index={i} size="1.6em" />
                <span>{text}</span>
              </button>
            {/each}
          </div>
          {#if q.type === 'multi'}
            <button class="btn btn-primary btn-lg submit" disabled={selected.length === 0} onclick={submit}>
              Antwort senden
            </button>
          {/if}
        </div>
      {/if}
    {:else if s.phase === 'reveal' && s.result}
      <div class="message result">
        {#if s.result.correct}
          <div class="big-icon" aria-hidden="true">✓</div>
          <h1>Richtig!</h1>
          <p class="gain">+{pts(s.result.points)}</p>
          {#if s.result.streak >= 2}<p class="streak">🔥 {s.result.streak}er-Serie</p>{/if}
        {:else}
          <div class="big-icon" aria-hidden="true">✕</div>
          <h1>{s.result.answered ? 'Leider falsch' : 'Zu langsam!'}</h1>
          <p class="muted-strong">Kopf hoch – nächste Runde!</p>
        {/if}
        <p class="rankline">Du bist auf <strong>Platz {s.rank}</strong></p>
        {#if s.ahead}
          <p class="ahead">{pts(s.ahead.gap)} Punkte hinter <strong>{s.ahead.name}</strong></p>
        {/if}
      </div>
    {:else if s.phase === 'leaderboard' || s.phase === 'reveal'}
      <div class="message">
        <p class="badge">Zwischenstand</p>
        <div class="rank-big">{s.rank}.</div>
        <h1>Platz {s.rank} von {s.playerCount}</h1>
        <p class="lead">{pts(s.score)} Punkte</p>
        {#if s.ahead}
          <p class="muted">{pts(s.ahead.gap)} Punkte hinter {s.ahead.name}</p>
        {:else if s.rank === 1}
          <p class="muted">Du führst! 🎉</p>
        {/if}
      </div>
    {:else if s.phase === 'podium'}
      <div class="message">
        {#if s.rank <= 3}
          <div class="medal" aria-hidden="true">{medal(s.rank)}</div>
        {/if}
        <p class="badge">Endstand</p>
        <h1>Platz {s.rank} von {s.playerCount}</h1>
        <p class="lead">{pts(s.score)} Punkte</p>
        <p class="muted">{s.rank === 1 ? 'Gewonnen! Stark gespielt!' : s.rank <= 3 ? 'Auf dem Podest – super!' : 'Danke fürs Mitspielen!'}</p>
        <a class="btn btn-primary btn-lg" href="/" onclick={() => player.reset()}>Neues Spiel</a>
      </div>
    {/if}
  </main>
</div>

<style>
  .play {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 100dvh;
    transition: background-color 0.3s ease;
  }
  .play.good {
    background: linear-gradient(180deg, #15803d, #166534);
  }
  .play.bad {
    background: linear-gradient(180deg, #b91c1c, #7f1d1d);
  }

  .bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: calc(0.6rem + var(--safe-top)) calc(1rem + var(--safe-right)) 0.6rem calc(1rem + var(--safe-left));
    background: rgb(0 0 0 / 0.25);
    font-weight: 800;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .progress {
    flex: none;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .score {
    flex: none;
  }
  .score {
    padding: 0.2em 0.7em;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-ink);
    font-variant-numeric: tabular-nums;
  }
  .offline {
    padding: 0.5rem 1rem;
    background: var(--warn);
    color: #111;
    text-align: center;
    font-weight: 700;
  }

  .stage {
    flex: 1;
    display: flex;
    flex-direction: column;
    padding: 1rem calc(1rem + var(--safe-right)) calc(1rem + var(--safe-bottom)) calc(1rem + var(--safe-left));
  }

  .message {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    text-align: center;
    max-width: 560px;
    width: 100%;
    margin: 0 auto;
    animation: pop 0.35s cubic-bezier(0.2, 1.4, 0.4, 1);
  }
  .message h1 {
    font-size: clamp(1.6rem, 7vw, 2.4rem);
    margin: 0;
  }
  .lead {
    font-size: 1.2rem;
    font-weight: 700;
    margin: 0;
  }
  .muted-strong {
    color: rgb(255 255 255 / 0.85);
    margin: 0;
  }
  .emoji,
  .medal {
    font-size: 4rem;
    line-height: 1;
  }
  .medal {
    font-size: 6rem;
    animation: bounce 1.2s ease-in-out infinite;
  }
  .check,
  .big-icon {
    display: grid;
    place-items: center;
    width: 96px;
    height: 96px;
    border-radius: 50%;
    background: var(--good);
    font-size: 3rem;
    font-weight: 900;
    box-shadow: 0 0 0 10px rgb(22 163 74 / 0.25);
  }
  .big-icon {
    background: rgb(255 255 255 / 0.95);
    color: #15803d;
    box-shadow: 0 0 0 12px rgb(255 255 255 / 0.18);
  }
  .bad .big-icon {
    color: #b91c1c;
  }
  .gain {
    font-size: 2.4rem;
    font-weight: 900;
    margin: 0;
    padding: 0.1em 0.6em;
    border-radius: 14px;
    background: rgb(0 0 0 / 0.2);
  }
  .streak {
    margin: 0;
    font-weight: 800;
    font-size: 1.15rem;
  }
  .rankline {
    margin: 1rem 0 0;
    font-size: 1.2rem;
  }
  .ahead {
    margin: 0;
    color: rgb(255 255 255 / 0.85);
  }
  .rank-big {
    font-size: clamp(4rem, 20vw, 7rem);
    font-weight: 900;
    line-height: 1;
    color: var(--accent);
  }
  .waiting {
    margin: 0;
  }
  .dots i {
    font-style: normal;
    animation: blink 1.4s infinite both;
  }
  .dots i:nth-child(2) {
    animation-delay: 0.2s;
  }
  .dots i:nth-child(3) {
    animation-delay: 0.4s;
  }
  .leave {
    margin-top: 1.5rem;
    color: var(--muted);
  }

  .intro .qtext {
    font-size: clamp(1.4rem, 6vw, 2.2rem);
  }
  .ready {
    width: min(100%, 320px);
    height: 10px;
    margin-top: 1rem;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent) 0 0) no-repeat var(--surface-2);
    animation: fill linear forwards;
    background-size: 0% 100%;
  }

  .chosen {
    display: flex;
    gap: 0.5rem;
  }
  .mini {
    display: grid;
    place-items: center;
    width: 72px;
    height: 72px;
    border-radius: 18px;
    background: var(--c);
    box-shadow: 0 5px 0 rgb(0 0 0 / 0.3);
  }

  /* Question + answers: fills the screen */
  .question {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
  }
  .qhead {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .qtext {
    margin: 0;
    font-weight: 800;
    overflow-wrap: anywhere;
    hyphens: auto;
  }
  .qtext.small {
    flex: 1;
    max-height: 26dvh;
    overflow-y: auto;
    font-size: clamp(1rem, 3vw + 0.3rem, 2rem);
    line-height: 1.25;
  }
  .qtext.small.t1 {
    font-size: clamp(0.95rem, 2.4vw + 0.35rem, 1.6rem);
  }
  .qtext.small.t2 {
    font-size: clamp(0.9rem, 2vw + 0.3rem, 1.35rem);
  }
  .qimg {
    max-height: 18dvh;
    width: auto;
    max-width: 100%;
    margin: 0 auto;
    border-radius: 12px;
    object-fit: contain;
  }
  .hint {
    margin: 0;
    color: var(--muted);
    font-weight: 700;
    text-align: center;
  }
  .answers {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-auto-rows: 1fr;
    gap: 0.6rem;
    min-height: min(240px, 45dvh);
  }
  /* Long answers: stacked at full width, left-aligned text – needs much less height */
  .answers.list {
    grid-template-columns: minmax(0, 1fr);
    /* Each tile is as tall as its text; free space is distributed evenly */
    grid-auto-rows: auto;
    align-content: stretch;
  }
  .answers.list .tile {
    flex-direction: row;
    justify-content: flex-start;
    gap: 0.75rem;
    padding: 0.6rem 0.9rem;
    text-align: left;
    font-size: clamp(0.95rem, 2.2vw + 0.4rem, 1.4rem);
  }
  .answers.list .tile :global(svg) {
    flex: none;
  }
  .answers.list.n3 .tile:last-child {
    grid-column: auto;
  }
  .answers.n2 {
    grid-template-columns: 1fr;
  }
  .answers.n3 .tile:last-child {
    grid-column: 1 / -1;
  }
  @media (orientation: landscape) and (min-width: 600px) {
    .answers.n2 {
      grid-template-columns: 1fr 1fr;
    }
  }
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    padding: 0.75rem;
    border: 0;
    border-radius: 18px;
    background: var(--c);
    color: #fff;
    font-weight: 800;
    font-size: clamp(1rem, 3vw + 0.3rem, 2rem);
    line-height: 1.2;
    text-align: center;
    overflow-wrap: anywhere;
    hyphens: auto;
    cursor: pointer;
    box-shadow: 0 6px 0 rgb(0 0 0 / 0.3);
    transition:
      transform 0.08s ease,
      box-shadow 0.08s ease,
      filter 0.15s;
    touch-action: manipulation;
  }
  .tile:active {
    transform: translateY(4px);
    box-shadow: 0 2px 0 rgb(0 0 0 / 0.3);
  }
  .tile.on {
    outline: 5px solid #fff;
    outline-offset: -5px;
  }
  .tile.on::after {
    content: '✓';
    position: absolute;
    top: 0.5rem;
    right: 0.6rem;
    display: grid;
    place-items: center;
    width: 1.6em;
    height: 1.6em;
    border-radius: 50%;
    background: #fff;
    color: var(--c);
    font-size: 0.9rem;
  }
  .submit {
    position: sticky;
    bottom: calc(0.5rem + var(--safe-bottom));
    width: 100%;
    flex: none;
  }

  /* Short screens (phone in landscape): hide the image (it is shown on the host screen), make everything more compact */
  @media (max-height: 640px) {
    .qimg {
      display: none;
    }
  }
  @media (max-height: 480px) {
    .stage {
      padding-top: 0.5rem;
    }
    .bar {
      padding-block: calc(0.35rem + var(--safe-top)) 0.35rem;
    }
    .message {
      gap: 0.4rem;
    }
    .message h1 {
      font-size: 1.4rem;
    }
    .check,
    .big-icon {
      width: 56px;
      height: 56px;
      font-size: 1.8rem;
      box-shadow: none;
    }
    .gain {
      font-size: 1.6rem;
    }
    .rank-big {
      font-size: 3rem;
    }
    .medal {
      font-size: 3rem;
    }
    .emoji {
      font-size: 2.5rem;
    }
    .rankline {
      margin-top: 0.25rem;
    }
    .leave {
      margin-top: 0.25rem;
    }
    .message .btn-lg {
      min-height: 44px;
      padding-block: 0.4em;
    }
    .answers {
      min-height: 0;
    }
    .answers:not(.list) {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .answers.n2:not(.list) {
      grid-template-columns: 1fr 1fr;
    }
    .answers.n3:not(.list) {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .answers.n3 .tile:last-child {
      grid-column: auto;
    }
  }

  @keyframes pop {
    from {
      opacity: 0;
      transform: scale(0.94);
    }
  }
  @keyframes fill {
    to {
      background-size: 100% 100%;
    }
  }
  @keyframes blink {
    0%,
    80%,
    100% {
      opacity: 0.2;
    }
    40% {
      opacity: 1;
    }
  }
  @keyframes bounce {
    50% {
      transform: translateY(-10px) rotate(-4deg);
    }
  }
</style>
