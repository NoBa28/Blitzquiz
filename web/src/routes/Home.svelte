<script lang="ts">
  import { onMount } from 'svelte';
  import { LIMITS } from '../../../shared/types.ts';
  import Logo from '../components/Logo.svelte';
  import { api } from '../lib/api.ts';
  import { player } from '../lib/player.svelte.ts';
  import { navigate, router } from '../lib/router.svelte.ts';

  let step = $state<'pin' | 'name'>('pin');
  let pin = $state('');
  let name = $state('');
  let quizTitle = $state('');
  let error = $state('');
  let busy = $state(false);
  let pinInput = $state<HTMLInputElement>();
  let nameInput = $state<HTMLInputElement>();

  const hasSession = player.hasSession;

  onMount(() => {
    const fromUrl = router.search.get('pin')?.replace(/\D/g, '').slice(0, 6) ?? '';
    if (fromUrl.length === 6) {
      pin = fromUrl;
      void checkPin();
    } else {
      pinInput?.focus();
    }
    try {
      name = localStorage.getItem('blitzquiz.name') ?? '';
    } catch {
      /* ignore */
    }
  });

  function onPinInput() {
    pin = pin.replace(/\D/g, '').slice(0, 6);
    error = '';
  }

  async function checkPin(e?: SubmitEvent) {
    e?.preventDefault();
    if (pin.length !== 6) {
      error = 'Die PIN hat 6 Ziffern.';
      return;
    }
    busy = true;
    error = '';
    try {
      const game = await api.game(pin);
      if (game.locked) {
        error = 'Dieses Spiel ist gesperrt.';
        return;
      }
      quizTitle = game.title;
      step = 'name';
      queueMicrotask(() => nameInput?.focus());
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }

  async function join(e: SubmitEvent) {
    e.preventDefault();
    if (!name.trim()) {
      error = 'Bitte gib einen Namen ein.';
      return;
    }
    busy = true;
    error = '';
    try {
      await player.join(pin, name.trim());
      try {
        localStorage.setItem('blitzquiz.name', name.trim());
      } catch {
        /* ignore */
      }
      navigate('/play');
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }

  function back() {
    step = 'pin';
    error = '';
    history.replaceState(null, '', '/');
    queueMicrotask(() => pinInput?.focus());
  }
</script>

<main class="center-screen">
  <div class="home">
    <div class="brand">
      <Logo size="lg" />
      <p class="tagline">Schnell denken. Schneller tippen.</p>
    </div>

    {#if hasSession}
      <a class="resume card" href="/play">
        <span>Du bist noch in einem Spiel.</span>
        <strong>Zurück ins Spiel →</strong>
      </a>
    {/if}

    <div class="card join">
      {#if step === 'pin'}
        <form onsubmit={checkPin} class="stack" novalidate>
          <label for="pin" class="sr-only">Spiel-PIN</label>
          <input
            id="pin"
            bind:this={pinInput}
            bind:value={pin}
            oninput={onPinInput}
            class="input big"
            inputmode="numeric"
            autocomplete="off"
            enterkeyhint="go"
            placeholder="Spiel-PIN"
            maxlength="6"
            aria-invalid={!!error}
            aria-describedby={error ? 'join-error' : undefined}
          />
          <button class="btn btn-primary btn-lg" disabled={busy}>
            {busy ? 'Suche Spiel…' : 'Weiter'}
          </button>
        </form>
      {:else}
        <form onsubmit={join} class="stack" novalidate>
          <div class="found">
            <span class="badge">PIN {pin}</span>
            <strong>{quizTitle}</strong>
          </div>
          <label for="name" class="sr-only">Dein Name</label>
          <input
            id="name"
            bind:this={nameInput}
            bind:value={name}
            oninput={() => (error = '')}
            class="input big"
            autocomplete="nickname"
            autocapitalize="words"
            enterkeyhint="go"
            spellcheck="false"
            placeholder="Dein Name"
            maxlength={LIMITS.nickname}
            aria-invalid={!!error}
            aria-describedby={error ? 'join-error' : undefined}
          />
          <button class="btn btn-primary btn-lg" disabled={busy}>
            {busy ? 'Trete bei…' : 'Los geht’s!'}
          </button>
          <button type="button" class="btn btn-ghost btn-sm" onclick={back}>Andere PIN eingeben</button>
        </form>
      {/if}
      {#if error}
        <p id="join-error" class="error-text" role="alert">{error}</p>
      {/if}
    </div>

    <div class="create">
      <span class="muted">Selbst ein Quiz machen?</span>
      <a class="btn" href="/quizzes">Quiz erstellen & leiten</a>
    </div>
  </div>
</main>

<style>
  .home {
    width: min(100%, 420px);
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }
  .brand {
    text-align: center;
  }
  .tagline {
    margin: 0.75rem 0 0;
    color: var(--muted);
    font-weight: 600;
  }
  .join {
    padding: clamp(1.25rem, 5vw, 1.75rem);
    box-shadow: var(--shadow);
  }
  .big {
    min-height: 64px;
    text-align: center;
    font-size: 1.6rem;
    font-weight: 800;
    letter-spacing: 0.04em;
  }
  #pin {
    letter-spacing: 0.25em;
    font-variant-numeric: tabular-nums;
  }
  #pin::placeholder,
  #name::placeholder {
    letter-spacing: 0.02em;
    font-weight: 700;
    color: rgb(255 255 255 / 0.35);
  }
  .found {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.4rem;
    text-align: center;
    font-size: 1.1rem;
  }
  .error-text {
    margin: 1rem 0 0;
    text-align: center;
  }
  .resume {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    text-decoration: none;
    color: var(--text);
    border-color: var(--accent);
    padding: 1rem 1.25rem;
  }
  .resume strong {
    color: var(--accent);
  }
  .create {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.95rem;
  }
</style>
