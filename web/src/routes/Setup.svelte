<script lang="ts">
  import { onMount } from 'svelte';
  import AuthCard from '../components/AuthCard.svelte';
  import PasswordField from '../components/PasswordField.svelte';
  import { api } from '../lib/api.ts';
  import { auth } from '../lib/auth.svelte.ts';
  import { navigate } from '../lib/router.svelte.ts';

  let token = $state('');
  let username = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);

  onMount(async () => {
    token = new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
    history.replaceState(null, '', location.pathname);
    await auth.load();
    if (!auth.setupNeeded) navigate('/login', { replace: true });
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      const { user } = await api.setup(token, username, password);
      auth.set(user);
      await auth.load(true);
      navigate('/admin', { replace: true });
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<AuthCard title="Ersteinrichtung">
  <p class="muted">Lege das Administrator-Konto an. Damit verwaltest du Benutzer, Einladungen und alle Inhalte.</p>
  {#if !token}
    <p class="error-text">Der Einrichtungslink fehlt. Du findest ihn im Terminal, in dem die App läuft.</p>
  {:else}
    <form class="stack" onsubmit={submit}>
      <label class="field">
        Benutzername
        <input class="input" bind:value={username} autocomplete="username" autocapitalize="off" required maxlength="32" />
      </label>
      <PasswordField bind:value={password} {username} />
      {#if error}<p class="error-text" role="alert">{error}</p>{/if}
      <button class="btn btn-primary btn-lg" disabled={busy || !username || !password}>Admin-Konto erstellen</button>
    </form>
  {/if}
</AuthCard>
