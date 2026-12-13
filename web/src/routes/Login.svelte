<script lang="ts">
  import { onMount } from 'svelte';
  import AuthCard from '../components/AuthCard.svelte';
  import PasswordField from '../components/PasswordField.svelte';
  import { api } from '../lib/api.ts';
  import { auth, safeNext } from '../lib/auth.svelte.ts';
  import { navigate, router } from '../lib/router.svelte.ts';

  let username = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);
  const next = $derived(safeNext(router.search.get('next')));

  onMount(async () => {
    await auth.load();
    if (auth.user) navigate(next, { replace: true });
    else if (auth.setupNeeded) error = 'Die App ist noch nicht eingerichtet. Den Einrichtungslink findest du im Terminal, in dem die App läuft.';
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      const { user } = await api.login(username, password);
      auth.set(user);
      navigate(next, { replace: true });
    } catch (err) {
      error = (err as Error).message;
      password = '';
    } finally {
      busy = false;
    }
  }
</script>

<AuthCard title="Anmelden">
  <p class="muted">Melde dich an, um Quizze zu erstellen und Spiele zu leiten. Zum Mitspielen brauchst du kein Konto.</p>
  <form class="stack" onsubmit={submit}>
    <label class="field">
      Benutzername
      <!-- svelte-ignore a11y_autofocus -->
      <input class="input" bind:value={username} autocomplete="username" autocapitalize="off" spellcheck="false" required maxlength="32" autofocus />
    </label>
    <PasswordField bind:value={password} autocomplete="current-password" check={false} />
    {#if error}<p class="error-text" role="alert">{error}</p>{/if}
    <button class="btn btn-primary btn-lg" disabled={busy || !username || !password}>
      {busy ? 'Prüfe…' : 'Anmelden'}
    </button>
  </form>
  {#if auth.registration === 'open'}
    <p class="muted">Noch kein Konto? <a href="/register">Jetzt registrieren</a></p>
  {:else if auth.registration === 'invite'}
    <p class="muted">Ein Konto erhältst du über einen Einladungslink.</p>
  {/if}
  <p class="muted small">Passwort vergessen? Bitte die Person, die dich eingeladen hat, um einen Link zum Zurücksetzen.</p>
</AuthCard>

<style>
  .small {
    font-size: 0.85rem;
  }
</style>
