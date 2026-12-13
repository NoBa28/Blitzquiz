<script lang="ts">
  import { onMount } from 'svelte';
  import AuthCard from '../components/AuthCard.svelte';
  import PasswordField from '../components/PasswordField.svelte';
  import { api } from '../lib/api.ts';
  import { auth } from '../lib/auth.svelte.ts';
  import { navigate } from '../lib/router.svelte.ts';

  let token = $state('');
  let password = $state('');
  let repeat = $state('');
  let error = $state('');
  let busy = $state(false);

  onMount(() => {
    token = new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
    history.replaceState(null, '', location.pathname);
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (password !== repeat) {
      error = 'Die Passwörter stimmen nicht überein.';
      return;
    }
    busy = true;
    error = '';
    try {
      const { user } = await api.resetPassword(token, password);
      auth.set(user);
      navigate('/quizzes', { replace: true });
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<AuthCard title="Neues Passwort">
  {#if !token}
    <p class="error-text">Dieser Link ist unvollständig.</p>
  {:else}
    <p class="muted">Wähle ein neues Passwort. Danach wirst du auf allen anderen Geräten abgemeldet.</p>
    <form class="stack" onsubmit={submit}>
      <PasswordField bind:value={password} />
      <PasswordField bind:value={repeat} label="Passwort wiederholen" check={false} />
      {#if error}<p class="error-text" role="alert">{error}</p>{/if}
      <button class="btn btn-primary btn-lg" disabled={busy || !password || !repeat}>Passwort speichern</button>
    </form>
  {/if}
</AuthCard>
