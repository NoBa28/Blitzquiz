<script lang="ts">
  import { onMount } from 'svelte';
  import type { QuizSummary } from '../../../shared/types.ts';
  import AppHeader from '../components/AppHeader.svelte';
  import Spinner from '../components/Spinner.svelte';
  import { api, copyText, downloadExport, shareUrl } from '../lib/api.ts';
  import { auth } from '../lib/auth.svelte.ts';
  import { navigate } from '../lib/router.svelte.ts';
  import { sampleQuiz } from '../lib/sample.ts';
  import { dismissable } from '../lib/dismissable.ts';

  let quizzes = $state<QuizSummary[] | null>(null);
  let error = $state('');
  let info = $state('');
  let busy = $state(false);
  let fileInput = $state<HTMLInputElement>();
  let infoTimer: ReturnType<typeof setTimeout> | undefined;

  async function load() {
    quizzes = await api.quizzes();
  }

  onMount(async () => {
    if (await auth.require()) await run(load);
  });

  function flash(text: string) {
    info = text;
    clearTimeout(infoTimer);
    infoTimer = setTimeout(() => (info = ''), 3000);
  }

  async function run(fn: () => Promise<unknown>) {
    busy = true;
    error = '';
    try {
      await fn();
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }

  const create = () =>
    run(async () => {
      const quiz = await api.createQuiz();
      navigate(`/edit/${quiz.id}`);
    });

  const createSample = () =>
    run(async () => {
      await api.createQuiz(sampleQuiz);
      await load();
    });

  const duplicate = (id: string) =>
    run(async () => {
      await api.copyQuiz(id);
      await load();
    });

  async function share(quiz: QuizSummary) {
    if (quiz.visibility !== 'link') {
      flash('Dieses Quiz ist privat. Öffne es und wähle «Teilen», um es freizugeben.');
      return;
    }
    const url = shareUrl(quiz.id);
    if (await copyText(url)) flash('Teilen-Link kopiert.');
    else prompt('Teilen-Link:', url);
  }

  const remove = (quiz: QuizSummary) => {
    if (!confirm(`«${quiz.title}» endgültig löschen? Das kann nicht rückgängig gemacht werden.`)) return;
    void run(async () => {
      await api.deleteQuiz(quiz.id);
      await load();
    });
  };

  async function importFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    await run(async () => {
      if (file.size > 40 * 1024 * 1024) throw new Error('Die Datei ist zu gross.');
      let data: unknown;
      try {
        data = JSON.parse(await file.text());
      } catch {
        throw new Error('Die Datei ist kein gültiges JSON.');
      }
      const quiz = await api.importQuiz(data);
      navigate(`/edit/${quiz.id}`);
    });
  }

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString('de-CH', { day: 'numeric', month: 'short', year: 'numeric' });
</script>

<AppHeader>
  <a class="btn btn-ghost btn-sm" href="/">Spiel beitreten</a>
</AppHeader>

<main class="page">
  <div class="top">
    <h1>Meine Quizze</h1>
    <div class="actions">
      <button class="btn" onclick={() => fileInput?.click()} disabled={busy || !quizzes}>Importieren</button>
      <button class="btn btn-primary" onclick={create} disabled={busy || !quizzes}>+ Neues Quiz</button>
    </div>
    <input
      bind:this={fileInput}
      type="file"
      accept="application/json,.json"
      class="sr-only"
      tabindex="-1"
      onchange={importFile}
    />
  </div>

  {#if error}<p class="error-text" role="alert">{error}</p>{/if}
  {#if info}<p class="toast" role="status">{info}</p>{/if}

  {#if quizzes === null}
    {#if !error}<div class="loading"><Spinner /></div>{/if}
  {:else if quizzes.length === 0}
    <div class="empty card">
      <div class="emoji" aria-hidden="true">✨</div>
      <h2>Erstelle dein erstes Quiz</h2>
      <p class="muted">Fragen schreiben, Spiel starten, Freunde treten mit der PIN bei.</p>
      <div class="row wrap">
        <button class="btn btn-primary btn-lg" onclick={create} disabled={busy}>Quiz erstellen</button>
        <button class="btn btn-lg" onclick={createSample} disabled={busy}>Beispielquiz anlegen</button>
      </div>
    </div>
  {:else}
    <ul class="grid">
      {#each quizzes as quiz (quiz.id)}
        {@const title = quiz.title || 'Ohne Titel'}
        <li class="quiz card">
          <a class="cover" href="/edit/{quiz.id}" aria-label="{title} bearbeiten">
            {#if quiz.cover}
              <img src="/media/{quiz.cover}" alt="" loading="lazy" />
            {:else}
              <span class="cover-fallback" aria-hidden="true">?</span>
            {/if}
            <span class="count">{quiz.questionCount} {quiz.questionCount === 1 ? 'Frage' : 'Fragen'}</span>
          </a>
          <div class="body">
            <h2>{title}</h2>
            {#if quiz.description}<p class="desc muted">{quiz.description}</p>{/if}
            <p class="meta muted">
              Geändert {formatDate(quiz.updatedAt)}
              <span class="badge">{quiz.visibility === 'link' ? '🔗 geteilt' : '🔒 privat'}</span>
            </p>
            {#if quiz.problems > 0}
              <a class="fix" href="/edit/{quiz.id}">
                ⚠️ Noch nicht startbar: {quiz.problems} {quiz.problems === 1 ? 'Punkt fehlt' : 'Punkte fehlen'} – jetzt beheben
              </a>
            {/if}
          </div>
          <div class="buttons">
            <a
              class="btn btn-primary"
              class:disabled={quiz.problems > 0}
              href={quiz.problems > 0 ? undefined : `/host/new/${quiz.id}`}
              aria-disabled={quiz.problems > 0}
              title={quiz.problems > 0 ? 'Zuerst die Probleme im Editor beheben' : 'Live-Spiel starten'}
            >
              ▶ Starten
            </a>
            <a class="btn" href="/edit/{quiz.id}" aria-label="Bearbeiten">
              <span aria-hidden="true" class="edit-icon">✎</span><span class="edit-label">Bearbeiten</span>
            </a>
            <details class="more" use:dismissable>
              <summary class="btn btn-icon" aria-label="Weitere Aktionen">⋯</summary>
              <div class="menu card">
                <button class="btn btn-ghost" onclick={() => share(quiz)}>Teilen-Link kopieren</button>
                <button class="btn btn-ghost" onclick={() => duplicate(quiz.id)}>Duplizieren</button>
                <button class="btn btn-ghost" onclick={() => run(() => downloadExport(quiz.id, title))}>Exportieren</button>
                <button class="btn btn-ghost danger" onclick={() => remove(quiz)}>Löschen</button>
              </div>
            </details>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin: 1rem 0 1.5rem;
  }
  .top h1 {
    margin: 0;
    overflow-wrap: break-word;
    font-size: clamp(1.6rem, 5vw, 2.2rem);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .toast {
    position: fixed;
    left: 50%;
    bottom: calc(1.5rem + var(--safe-bottom));
    translate: -50% 0;
    z-index: 30;
    margin: 0;
    padding: 0.7rem 1.2rem;
    border-radius: 12px;
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 800;
    box-shadow: var(--shadow);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 3rem 1.5rem;
  }
  .empty .emoji {
    font-size: 3rem;
  }
  .wrap {
    flex-wrap: wrap;
    justify-content: center;
  }
  .loading {
    display: grid;
    place-items: center;
    padding: 4rem;
  }

  .grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
    gap: 1rem;
  }
  .quiz {
    display: flex;
    flex-direction: column;
    padding: 0;
  }
  .cover {
    position: relative;
    display: block;
    aspect-ratio: 16 / 8;
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    overflow: hidden;
    background: linear-gradient(135deg, var(--a1), var(--a2));
  }
  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .cover-fallback {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 4rem;
    font-weight: 900;
    color: rgb(255 255 255 / 0.35);
  }
  .count {
    position: absolute;
    left: 0.75rem;
    bottom: 0.75rem;
    padding: 0.2em 0.65em;
    border-radius: 999px;
    background: rgb(0 0 0 / 0.6);
    font-size: 0.8rem;
    font-weight: 700;
    color: #fff;
  }
  .body {
    flex: 1;
    padding: 1rem 1.1rem 0.5rem;
  }
  .body h2 {
    font-size: 1.15rem;
    margin: 0 0 0.25rem;
    overflow-wrap: anywhere;
  }
  .desc {
    margin: 0 0 0.5rem;
    font-size: 0.9rem;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    font-size: 0.85rem;
  }
  .fix {
    display: block;
    margin-top: 0.6rem;
    padding: 0.5rem 0.7rem;
    border-radius: 10px;
    background: rgb(245 158 11 / 0.14);
    color: #fcd34d;
    font-size: 0.88rem;
    font-weight: 700;
    text-decoration: none;
  }
  .fix:hover {
    background: rgb(245 158 11 / 0.22);
  }
  .quiz {
    container-type: inline-size;
  }
  .buttons {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 0.5rem;
    padding: 0.75rem 1.1rem 1.1rem;
  }
  .buttons > .btn {
    min-width: 0;
  }
  .edit-icon {
    display: none;
  }
  /* Narrow cards (small phones): show "edit" as an icon only */
  @container (max-width: 300px) {
    .edit-icon {
      display: inline;
    }
    .edit-label {
      display: none;
    }
    .buttons {
      padding-inline: 0.9rem;
    }
  }
  .btn.disabled {
    opacity: 0.45;
    pointer-events: none;
    box-shadow: none;
  }
  .more {
    position: relative;
  }
  .more summary {
    list-style: none;
  }
  .more summary::-webkit-details-marker {
    display: none;
  }
  .menu {
    position: absolute;
    right: 0;
    bottom: calc(100% + 0.4rem);
    z-index: 10;
    display: flex;
    flex-direction: column;
    min-width: 180px;
    padding: 0.4rem;
    background: var(--bg-2);
    box-shadow: var(--shadow);
  }
  .menu .btn {
    justify-content: flex-start;
  }
  .danger {
    color: #fca5a5;
  }
</style>
