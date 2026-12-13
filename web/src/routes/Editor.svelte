<script lang="ts">
  import { onMount } from 'svelte';
  import {
    LIMITS,
    POINT_MULTIPLIERS,
    TIME_LIMITS,
    questionProblems,
    quizProblems,
    type Question,
    type QuestionType,
  } from '../../../shared/types.ts';
  import AppHeader from '../components/AppHeader.svelte';
  import ShareDialog from '../components/ShareDialog.svelte';
  import AnswerIcon from '../components/AnswerIcon.svelte';
  import Spinner from '../components/Spinner.svelte';
  import type { Visibility } from '../../../shared/types.ts';
  import { api, ApiError } from '../lib/api.ts';
  import { auth } from '../lib/auth.svelte.ts';
  import { prepareImage } from '../lib/image.ts';
  import { navigate } from '../lib/router.svelte.ts';

  let { id }: { id: string } = $props();

  let title = $state('');
  let description = $state('');
  let visibility = $state<Visibility>('private');
  let questions = $state<Question[]>([]);
  let current = $state(0);
  let loaded = $state(false);
  let loadError = $state('');
  let noAccess = $state(false);
  let shareOpen = $state(false);
  let status = $state<'saved' | 'dirty' | 'saving' | 'error'>('saved');
  let saveError = $state('');
  let uploadError = $state('');
  let uploading = $state(false);
  let dragOver = $state(false);
  let showSettings = $state(false);

  const TYPE_LABELS: Record<QuestionType, string> = {
    single: 'Quiz (eine Antwort)',
    multi: 'Mehrfachauswahl',
    truefalse: 'Wahr / Falsch',
  };
  const POINT_LABELS: Record<number, string> = { 0: 'Keine Punkte', 1: 'Normal', 2: 'Doppelt' };

  const q = $derived(questions[current]);
  const problems = $derived(quizProblems({ title, questions }));
  const currentProblems = $derived(q ? questionProblems(q) : []);
  /** Questions with open issues – for the "not ready to start" summary */
  const openQuestions = $derived(
    questions.map((x, i) => ({ i, problems: questionProblems(x) })).filter((x) => x.problems.length > 0),
  );

  function uid() {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
  }

  function blankQuestion(type: QuestionType): Question {
    const answers =
      type === 'truefalse'
        ? [
            { text: 'Wahr', correct: true },
            { text: 'Falsch', correct: false },
          ]
        : Array.from({ length: 4 }, (_, i) => ({ text: '', correct: i === 0 }));
    return { id: uid(), type, text: '', image: null, answers, timeLimit: type === 'truefalse' ? 10 : 20, points: 1 };
  }

  // ------------------------------------------------------------- Load/save
  let savedJson = '';
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> | null = null;

  const snapshot = () => JSON.stringify({ title, description, visibility, questions });

  onMount(() => {
    void auth.require().then((ok) => {
      if (!ok) return;
      api
        .quiz(id)
        .then((quiz) => {
          title = quiz.title;
          description = quiz.description;
          visibility = quiz.visibility;
          questions = quiz.questions;
          savedJson = snapshot();
          loaded = true;
        })
        .catch((err: Error) => {
          if (err instanceof ApiError && (err.status === 403 || err.status === 404)) noAccess = true;
          else loadError = err.message;
        });
    });

    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (status !== 'saved') e.preventDefault();
    };
    addEventListener('beforeunload', beforeUnload);
    return () => {
      removeEventListener('beforeunload', beforeUnload);
      clearTimeout(saveTimer);
      if (status === 'dirty') void save();
    };
  });

  $effect(() => {
    if (!loaded) return;
    const json = snapshot();
    if (json === savedJson) return;
    status = 'dirty';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 700);
  });

  async function save(): Promise<void> {
    if (saving) {
      await saving;
      return save();
    }
    const json = snapshot();
    if (json === savedJson) {
      status = 'saved';
      return;
    }
    status = 'saving';
    saving = (async () => {
      try {
        await api.saveQuiz(id, JSON.parse(json));
        savedJson = json;
        saveError = '';
        status = snapshot() === savedJson ? 'saved' : 'dirty';
      } catch (err) {
        status = 'error';
        saveError = (err as Error).message;
      }
    })();
    await saving;
    saving = null;
    if ((status as string) === 'dirty') saveTimer = setTimeout(save, 700);
  }

  async function startGame() {
    clearTimeout(saveTimer);
    await save();
    if (status === 'saved') navigate(`/host/new/${id}`);
  }

  // ---------------------------------------------------------------- Questions
  function addQuestion(type: QuestionType) {
    const nq = blankQuestion(type);
    if (q) {
      nq.timeLimit = q.timeLimit;
    }
    questions.splice(current + 1, 0, nq);
    current = Math.min(current + 1, questions.length - 1);
  }

  function duplicateQuestion(i: number) {
    const copy = { ...$state.snapshot(questions[i]!), id: uid() };
    questions.splice(i + 1, 0, copy);
    current = i + 1;
  }

  function deleteQuestion(i: number) {
    if (questions.length === 1) return;
    if (questions[i]!.text.trim() && !confirm('Diese Frage löschen?')) return;
    questions.splice(i, 1);
    current = Math.min(current, questions.length - 1);
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= questions.length) return;
    const [item] = questions.splice(i, 1);
    questions.splice(j, 0, item!);
    current = j;
  }

  function changeType(type: QuestionType) {
    if (!q || q.type === type) return;
    if (type === 'truefalse') {
      const firstCorrect = q.answers[0]?.correct ?? true;
      q.answers = [
        { text: 'Wahr', correct: firstCorrect },
        { text: 'Falsch', correct: !firstCorrect },
      ];
    } else if (q.type === 'truefalse') {
      q.answers = [...q.answers.map((a) => ({ ...a })), { text: '', correct: false }, { text: '', correct: false }];
    }
    q.type = type;
  }

  function toggleCorrect(i: number) {
    if (!q) return;
    if (q.type === 'truefalse') {
      q.answers.forEach((a, j) => (a.correct = j === i));
    } else {
      q.answers[i]!.correct = !q.answers[i]!.correct;
    }
  }

  function addAnswer() {
    if (q && q.answers.length < LIMITS.answersMax) q.answers.push({ text: '', correct: false });
  }

  function removeAnswer(i: number) {
    if (q && q.answers.length > LIMITS.answersMin) q.answers.splice(i, 1);
  }

  // ------------------------------------------------------------------- Images
  async function upload(file: File | undefined) {
    if (!file || !q) return;
    const target = q;
    uploading = true;
    uploadError = '';
    try {
      const blob = await prepareImage(file);
      const { name } = await api.uploadImage(blob);
      target.image = name;
    } catch (err) {
      uploadError = (err as Error).message;
    } finally {
      uploading = false;
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragOver = false;
    void upload(e.dataTransfer?.files[0]);
  }

  function onPaste(e: ClipboardEvent) {
    const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (file) {
      e.preventDefault();
      void upload(file);
    }
  }

  const statusText = $derived(
    { saved: 'Gespeichert', dirty: 'Ungespeichert', saving: 'Speichert…', error: 'Speichern fehlgeschlagen' }[status],
  );
</script>

<svelte:window onpaste={onPaste} />

<AppHeader>
  {#if !noAccess}
  <span class="save-status {status}" role="status" title={saveError}>
    <span class="dot" aria-hidden="true"></span>{statusText}
  </span>
  <button
    class="btn btn-primary btn-sm"
    onclick={startGame}
    disabled={!loaded || problems.length > 0}
    title={problems.length ? problems.join('\n') : 'Live-Spiel starten'}
  >
    ▶ <span class="hide-xs">Starten</span>
  </button>
  <button class="btn btn-sm" onclick={() => (shareOpen = true)} disabled={!loaded}>Teilen</button>
  {/if}
</AppHeader>

{#if shareOpen}
  <ShareDialog {id} {title} bind:visibility onclose={() => (shareOpen = false)} />
{/if}

{#if noAccess}
  <main class="center-screen">
    <div class="card stack no-access">
      <h1>Quiz nicht gefunden</h1>
      <p class="muted">
        Dieses Quiz gibt es nicht oder es gehört einem anderen Konto. Wurde es mit dir geteilt, kannst du dir über den
        Teilen-Link eine eigene Kopie erstellen.
      </p>
      <div class="row wrap">
        <a class="btn btn-primary" href="/q/{id}">Teilen-Link öffnen</a>
        <a class="btn" href="/quizzes">Meine Quizze</a>
      </div>
    </div>
  </main>
{:else if loadError}
  <main class="page"><p class="error-text">{loadError}</p><a href="/quizzes">Zurück</a></main>
{:else if !loaded}
  <main class="center-screen"><Spinner /></main>
{:else}
  <div class="editor">
    <aside class="sidebar" aria-label="Fragen">
      <div class="quiz-meta">
        <a href="/quizzes" class="back">← Meine Quizze</a>
        <input
          class="input title-input"
          bind:value={title}
          maxlength={LIMITS.quizTitle}
          placeholder="Titel des Quiz"
          aria-label="Titel des Quiz"
        />
        <button class="btn btn-ghost btn-sm" onclick={() => (showSettings = !showSettings)} aria-expanded={showSettings}>
          {showSettings ? 'Beschreibung ausblenden' : 'Beschreibung bearbeiten'}
        </button>
        {#if showSettings}
          <textarea
            class="textarea"
            bind:value={description}
            maxlength={LIMITS.quizDescription}
            placeholder="Kurze Beschreibung (optional)"
            aria-label="Beschreibung"
          ></textarea>
        {/if}
      </div>

      <ol class="qlist">
        {#each questions as item, i (item.id)}
          <li>
            <button class="qitem" class:active={i === current} onclick={() => (current = i)}>
              <span class="num">{i + 1}</span>
              <span class="preview">
                <span class="ptext">{item.text || 'Neue Frage'}</span>
                <span class="ptype muted">{TYPE_LABELS[item.type]} · {item.timeLimit}s</span>
              </span>
              {#if questionProblems(item).length}
                <span class="warn" title={questionProblems(item).join('\n')} aria-label="Hat Probleme">!</span>
              {/if}
            </button>
          </li>
        {/each}
      </ol>

      <div class="add">
        <span class="muted add-label">Frage hinzufügen:</span>
        <button class="btn btn-sm" onclick={() => addQuestion('single')} disabled={questions.length >= LIMITS.questionsPerQuiz}>
          + Quiz
        </button>
        <button class="btn btn-sm" onclick={() => addQuestion('multi')} disabled={questions.length >= LIMITS.questionsPerQuiz}>
          + Mehrfach
        </button>
        <button class="btn btn-sm" onclick={() => addQuestion('truefalse')} disabled={questions.length >= LIMITS.questionsPerQuiz}>
          + Wahr/Falsch
        </button>
      </div>
    </aside>

    {#if q}
      <main class="main">
        {#if problems.length > 0}
          <section class="blocking" aria-label="Noch nicht startbar">
            <strong>⚠️ Noch nicht startbar – das fehlt noch:</strong>
            <ul>
              {#if !title.trim()}<li>Das Quiz braucht einen Titel (links oben).</li>{/if}
              {#each openQuestions as item (item.i)}
                <li>
                  <button class="link" class:here={item.i === current} onclick={() => (current = item.i)}>
                    Frage {item.i + 1}
                  </button>: {item.problems.join(' ')}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        <div class="toolbar">
          <span class="qlabel">Frage {current + 1} von {questions.length}</span>
          <div class="row tools">
            <button class="btn btn-sm btn-icon" onclick={() => move(current, -1)} disabled={current === 0} aria-label="Nach oben verschieben" title="Nach oben">↑</button>
            <button class="btn btn-sm btn-icon" onclick={() => move(current, 1)} disabled={current === questions.length - 1} aria-label="Nach unten verschieben" title="Nach unten">↓</button>
            <button class="btn btn-sm" onclick={() => duplicateQuestion(current)} disabled={questions.length >= LIMITS.questionsPerQuiz}>Duplizieren</button>
            <button class="btn btn-sm btn-danger" onclick={() => deleteQuestion(current)} disabled={questions.length === 1}>Löschen</button>
          </div>
        </div>

        <div class="settings">
          <label class="field">
            Fragetyp
            <select class="select" value={q.type} onchange={(e) => changeType(e.currentTarget.value as QuestionType)}>
              {#each Object.entries(TYPE_LABELS) as [value, label] (value)}
                <option {value}>{label}</option>
              {/each}
            </select>
          </label>
          <label class="field">
            Zeitlimit
            <select class="select" bind:value={q.timeLimit}>
              {#each TIME_LIMITS as t (t)}
                <option value={t}>{t < 60 ? `${t} Sekunden` : `${t / 60} Minute${t > 60 ? 'n' : ''}`}</option>
              {/each}
            </select>
          </label>
          <label class="field">
            Punkte
            <select class="select" bind:value={q.points}>
              {#each POINT_MULTIPLIERS as p (p)}
                <option value={p}>{POINT_LABELS[p]}</option>
              {/each}
            </select>
          </label>
        </div>

        <textarea
          class="textarea question-text"
          bind:value={q.text}
          maxlength={LIMITS.questionText}
          placeholder="Frage eingeben…"
          aria-label="Fragetext"
          rows="2"
        ></textarea>

        <div
          class="media"
          class:over={dragOver}
          role="region"
          aria-label="Bild"
          ondragover={(e) => {
            e.preventDefault();
            dragOver = true;
          }}
          ondragleave={() => (dragOver = false)}
          ondrop={onDrop}
        >
          {#if q.image}
            <img src="/media/{q.image}" alt="Bild zur Frage" />
            <button class="btn btn-sm btn-danger remove-img" onclick={() => q && (q.image = null)}>Bild entfernen</button>
          {:else}
            <label class="upload">
              {#if uploading}
                <Spinner label="Lädt hoch…" />
              {:else}
                <span class="upload-icon" aria-hidden="true">🖼️</span>
                <strong>Bild hinzufügen</strong>
                <span class="muted">Klicken, hineinziehen oder einfügen · PNG, JPEG, WebP, GIF</span>
              {/if}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                class="sr-only"
                onchange={(e) => {
                  void upload(e.currentTarget.files?.[0]);
                  e.currentTarget.value = '';
                }}
              />
            </label>
          {/if}
        </div>
        {#if uploadError}<p class="error-text" role="alert">{uploadError}</p>{/if}

        <p class="answers-hint muted">
          {#if q.type === 'multi'}
            Markiere alle richtigen Antworten – Spieler müssen genau diese wählen.
          {:else if q.type === 'truefalse'}
            Wähle, ob die Aussage wahr oder falsch ist.
          {:else}
            Markiere die richtige Antwort (mehrere richtige sind erlaubt).
          {/if}
        </p>

        <div class="answers">
          {#each q.answers as answer, i (i)}
            <div class="answer c{i}" class:correct={answer.correct}>
              <span class="icon"><AnswerIcon index={i} size="1.4em" /></span>
              {#if q.type === 'truefalse'}
                <span class="fixed">{answer.text}</span>
              {:else}
                <input
                  class="answer-input"
                  bind:value={answer.text}
                  maxlength={LIMITS.answerText}
                  placeholder="Antwort {i + 1}{i >= 2 ? ' (optional)' : ''}"
                  aria-label="Antwort {i + 1}"
                />
              {/if}
              <button
                class="check"
                role={q.type === 'truefalse' ? 'radio' : 'checkbox'}
                aria-checked={answer.correct}
                aria-label="Antwort {i + 1} ist richtig"
                title={answer.correct ? 'Richtig' : 'Als richtig markieren'}
                onclick={() => toggleCorrect(i)}>✓</button
              >
              {#if q.type !== 'truefalse' && q.answers.length > LIMITS.answersMin}
                <button class="remove" aria-label="Antwort {i + 1} entfernen" title="Antwort entfernen" onclick={() => removeAnswer(i)}>×</button>
              {/if}
            </div>
          {/each}
          {#if q.type !== 'truefalse' && q.answers.length < LIMITS.answersMax}
            <button class="add-answer" onclick={addAnswer}>+ Antwort hinzufügen</button>
          {/if}
        </div>

        {#if currentProblems.length}
          <ul class="problems" aria-label="Probleme dieser Frage">
            {#each currentProblems as p (p)}<li>{p}</li>{/each}
          </ul>
        {/if}
        {#if status === 'error'}<p class="error-text">{saveError}</p>{/if}
      </main>
    {/if}
  </div>
{/if}

<style>
  .no-access {
    max-width: 480px;
  }
  .no-access h1 {
    margin: 0;
    font-size: 1.5rem;
  }
  .no-access p {
    margin: 0;
  }
  .save-status {
    display: inline-flex;
    align-items: center;
    gap: 0.4em;
    font-size: 0.85rem;
    color: var(--muted);
    white-space: nowrap;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--good-2);
  }
  .dirty .dot,
  .saving .dot {
    background: var(--warn);
  }
  .error {
    color: #fca5a5;
  }
  .error .dot {
    background: var(--bad-2);
  }

  .editor {
    flex: 1;
    display: grid;
    grid-template-columns: 300px minmax(0, 1fr);
    width: 100%;
    max-width: 1400px;
    margin: 0 auto;
  }

  .sidebar {
    position: sticky;
    top: 57px;
    align-self: start;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    max-height: calc(100dvh - 57px);
    overflow-y: auto;
    padding: 1rem;
    border-right: 1px solid var(--border);
  }
  .quiz-meta {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .back {
    font-size: 0.9rem;
    text-decoration: none;
    color: var(--muted);
  }
  .title-input {
    font-weight: 800;
    font-size: 1.1rem;
  }
  .quiz-meta .btn {
    align-self: flex-start;
    padding-inline: 0.25rem;
    color: var(--muted);
  }

  .qlist {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .qitem {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.6rem;
    border: 1px solid transparent;
    border-radius: 12px;
    background: var(--surface);
    text-align: left;
    cursor: pointer;
  }
  .qitem:hover {
    background: var(--surface-2);
  }
  .qitem.active {
    border-color: var(--accent);
    background: rgb(198 244 50 / 0.08);
  }
  .num {
    flex: none;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: var(--surface-2);
    font-weight: 800;
    font-size: 0.85rem;
  }
  .active .num {
    background: var(--accent);
    color: var(--accent-ink);
  }
  .preview {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .ptext {
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ptype {
    font-size: 0.78rem;
  }
  .warn {
    flex: none;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--warn);
    color: #111;
    font-weight: 900;
    font-size: 0.8rem;
  }
  .add {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .add-label {
    width: 100%;
    font-size: 0.85rem;
  }

  .main {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1.25rem clamp(1rem, 3vw, 2rem) calc(2rem + var(--safe-bottom));
    min-width: 0;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .qlabel {
    font-weight: 800;
    color: var(--muted);
  }
  .tools {
    gap: 0.4rem;
    flex-wrap: wrap;
  }
  .settings {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
    gap: 0.75rem;
  }
  .question-text {
    min-height: 0;
    font-size: clamp(1.2rem, 3vw, 1.6rem);
    font-weight: 800;
    text-align: center;
    padding: 1rem;
    field-sizing: content;
    resize: none;
  }

  .media {
    position: relative;
    display: grid;
    place-items: center;
    min-height: 160px;
    border: 2px dashed var(--border);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .media.over {
    border-color: var(--accent);
    background: rgb(198 244 50 / 0.06);
  }
  .media img {
    max-height: 320px;
    width: auto;
    object-fit: contain;
  }
  .remove-img {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    background: rgb(20 20 30 / 0.85);
  }
  .upload {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.3rem;
    padding: 1.5rem;
    width: 100%;
    height: 100%;
    justify-content: center;
    text-align: center;
    cursor: pointer;
  }
  .upload:focus-within {
    outline: 3px solid var(--accent);
  }
  .upload-icon {
    font-size: 2rem;
  }
  .upload .muted {
    font-size: 0.85rem;
  }
  .answers-hint {
    margin: 0;
    font-size: 0.9rem;
  }

  .answers {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
  }
  .answer {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 72px;
    padding: 0.5rem 0.6rem 0.5rem 0.5rem;
    border-radius: 16px;
    background: color-mix(in srgb, var(--c) 22%, transparent);
    border: 2px solid color-mix(in srgb, var(--c) 60%, transparent);
  }
  .answer.correct {
    border-color: var(--good-2);
    box-shadow: 0 0 0 1px var(--good-2);
  }
  .icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 12px;
    background: var(--c);
    color: #fff;
  }
  .answer-input {
    flex: 1;
    width: 0;
    min-width: 0;
    min-height: 44px;
    border: 0;
    background: transparent;
    font-weight: 700;
    font-size: 1.05rem;
  }
  .answer-input:focus {
    outline: none;
  }
  .fixed {
    flex: 1;
    font-weight: 800;
    font-size: 1.1rem;
  }
  .check {
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    border: 3px solid rgb(255 255 255 / 0.5);
    background: transparent;
    color: transparent;
    font-weight: 900;
    font-size: 1.1rem;
    cursor: pointer;
  }
  .check:hover {
    border-color: #fff;
    color: rgb(255 255 255 / 0.4);
  }
  .correct .check {
    border-color: var(--good-2);
    background: var(--good-2);
    color: #fff;
  }
  .remove {
    flex: none;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--muted);
    font-size: 1.4rem;
    cursor: pointer;
  }
  .remove:hover {
    background: var(--surface-2);
    color: var(--text);
  }
  .add-answer {
    min-height: 72px;
    border: 2px dashed var(--border);
    border-radius: 16px;
    background: transparent;
    color: var(--muted);
    font-weight: 700;
    cursor: pointer;
  }
  .add-answer:hover {
    border-color: var(--accent);
    color: var(--text);
  }
  .blocking {
    padding: 0.8rem 1rem;
    border-radius: 12px;
    border: 1px solid rgb(245 158 11 / 0.4);
    background: rgb(245 158 11 / 0.1);
    color: #fde68a;
    font-size: 0.92rem;
  }
  .blocking ul {
    margin: 0.4rem 0 0;
    padding-left: 1.2rem;
  }
  .blocking .link {
    padding: 0;
    border: 0;
    background: none;
    color: #fcd34d;
    font-weight: 800;
    text-decoration: underline;
    cursor: pointer;
  }
  .blocking .link.here {
    text-decoration: none;
  }
  .problems {
    margin: 0;
    padding: 0.75rem 1rem 0.75rem 2rem;
    border-radius: 12px;
    background: rgb(245 158 11 / 0.12);
    color: #fcd34d;
    font-size: 0.9rem;
  }

  /* -------------------------------------------------- Tablet & phone */
  @media (max-width: 860px) {
    .editor {
      grid-template-columns: minmax(0, 1fr);
    }
    .sidebar {
      min-width: 0;
      position: static;
      max-height: none;
      overflow: visible;
      border-right: 0;
      border-bottom: 1px solid var(--border);
    }
    .qlist {
      flex-direction: row;
      overflow-x: auto;
      scroll-snap-type: x proximity;
      padding-bottom: 0.25rem;
    }
    .qlist li {
      flex: 0 0 auto;
      width: min(220px, 60vw);
      scroll-snap-align: start;
    }
  }
  @media (max-width: 560px) {
    .answers {
      grid-template-columns: minmax(0, 1fr);
    }
    .answer {
      gap: 0.35rem;
      padding-inline: 0.4rem;
    }
    .icon {
      width: 38px;
      height: 38px;
    }
    .check {
      width: 36px;
      height: 36px;
    }
    .hide-xs {
      display: none;
    }
    .save-status {
      font-size: 0;
      gap: 0;
    }
  }
</style>
