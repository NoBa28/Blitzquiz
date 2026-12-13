<script lang="ts">
  import { onMount } from 'svelte';
  import AppHeader from '../components/AppHeader.svelte';
  import Spinner from '../components/Spinner.svelte';
  import { api, type PublicSummary } from '../lib/api.ts';
  import { auth } from '../lib/auth.svelte.ts';
  import { navigate } from '../lib/router.svelte.ts';

  let { id }: { id: string } = $props();

  let quiz = $state<PublicSummary | null>(null);
  let error = $state('');
  let busy = $state(false);
  const mine = $derived(!!quiz?.mine);
  const loginHref = $derived(`/login?next=${encodeURIComponent(`/q/${id}`)}`);

  onMount(() => {
    void auth.load();
    api
      .summary(id)
      .then((s) => (quiz = s))
      .catch((err: Error) => (error = err.message));
  });

  async function copy() {
    busy = true;
    try {
      const created = await api.copyQuiz(id);
      navigate(`/edit/${created.id}`);
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<AppHeader />

<main class="center-screen">
  {#if error && !quiz}
    <div class="card box">
      <h1>Quiz nicht verfügbar</h1>
      <p class="muted">{error} Vielleicht wurde es gelöscht oder ist nicht mehr geteilt.</p>
      <a class="btn btn-primary" href="/">Zur Startseite</a>
    </div>
  {:else if !quiz}
    <Spinner />
  {:else}
    <article class="card box">
      <div class="cover">
        {#if quiz.cover}
          <img src="/media/{quiz.cover}" alt="" />
        {:else}
          <span aria-hidden="true">?</span>
        {/if}
      </div>
      <div class="content">
        <p class="badge">{quiz.questionCount} {quiz.questionCount === 1 ? 'Frage' : 'Fragen'} · von {quiz.ownerName}</p>
        <h1>{quiz.title || 'Ohne Titel'}</h1>
        {#if quiz.description}<p class="desc">{quiz.description}</p>{/if}

        <div class="actions">
          {#if !auth.user}
            <a class="btn btn-primary btn-lg" href={loginHref}>Anmelden, um es zu leiten</a>
          {:else if quiz.problems > 0}
            <p class="badge badge-warn">Dieses Quiz ist noch nicht fertig und kann nicht gespielt werden.</p>
          {:else}
            <a class="btn btn-primary btn-lg" href="/host/new/{quiz.id}">▶ Spiel starten</a>
          {/if}
          {#if mine}
            <a class="btn btn-lg" href="/edit/{quiz.id}">Bearbeiten</a>
          {:else if auth.user}
            <button class="btn btn-lg" onclick={copy} disabled={busy}>Kopie bearbeiten</button>
          {/if}
        </div>
        <p class="hint muted">
          «Spiel starten» macht dich zum Host: Zeige deinen Bildschirm, die anderen treten mit der PIN bei – ohne Konto.
        </p>
        {#if error}<p class="error-text">{error}</p>{/if}
      </div>
    </article>
  {/if}
</main>

<style>
  .box {
    width: min(100%, 560px);
    padding: 0;
    overflow: hidden;
    box-shadow: var(--shadow);
  }
  .box > h1,
  .box > p,
  .box > a {
    margin: 1.5rem;
  }
  .cover {
    display: grid;
    place-items: center;
    aspect-ratio: 16 / 7;
    background: linear-gradient(135deg, var(--a1), var(--a2));
    font-size: 5rem;
    font-weight: 900;
    color: rgb(255 255 255 / 0.35);
  }
  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .content {
    padding: clamp(1.25rem, 4vw, 2rem);
  }
  h1 {
    margin: 0.5rem 0;
    font-size: clamp(1.6rem, 6vw, 2.4rem);
    overflow-wrap: anywhere;
  }
  .desc {
    color: var(--muted);
    white-space: pre-line;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin-top: 1.25rem;
  }
  .actions .btn {
    flex: 1 1 200px;
  }
  .hint {
    margin: 1rem 0 0;
    font-size: 0.9rem;
  }
</style>
