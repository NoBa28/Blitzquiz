<script lang="ts">
  import { onMount } from 'svelte';
  import { LIMITS } from '../../../shared/types.ts';
  import AuthCard from '../components/AuthCard.svelte';
  import PasswordField from '../components/PasswordField.svelte';
  import Spinner from '../components/Spinner.svelte';
  import { api } from '../lib/api.ts';
  import { auth } from '../lib/auth.svelte.ts';
  import { navigate } from '../lib/router.svelte.ts';

  let invite = $state('');
  let inviteValid = $state<boolean | null>(null);
  let username = $state('');
  let password = $state('');
  let repeat = $state('');
  let error = $state('');
  let busy = $state(false);

  onMount(async () => {
    // The invite code lives in the URL fragment (#invite=…) – it is never sent to the server or written to logs
    const fromHash = new URLSearchParams(location.hash.slice(1)).get('invite');
    if (fromHash) {
      invite = fromHash;
      history.replaceState(null, '', location.pathname);
    }
    await auth.load();
    if (auth.user) return navigate('/quizzes', { replace: true });
    inviteValid = auth.registration === 'open' ? true : invite ? (await api.checkInvite(invite).catch(() => ({ valid: false }))).valid : false;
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
      const { user } = await api.register(username, password, invite);
      auth.set(user);
      navigate('/quizzes', { replace: true });
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<AuthCard title="Konto erstellen">
  {#if inviteValid === null}
    <Spinner />
  {:else if auth.registration === 'closed'}
    <p class="muted">Die Registrierung ist zurzeit geschlossen.</p>
    <a class="btn" href="/login">Zur Anmeldung</a>
  {:else if !inviteValid}
    <p class="muted">
      Für ein Konto brauchst du einen gültigen <strong>Einladungslink</strong>. Dieser Link ist ungültig, abgelaufen oder
      fehlt.
    </p>
    <a class="btn" href="/">Zur Startseite</a>
  {:else}
    <form class="stack" onsubmit={submit}>
      <label class="field">
        Benutzername
        <input
          class="input"
          bind:value={username}
          autocomplete="username"
          autocapitalize="off"
          spellcheck="false"
          required
          minlength={LIMITS.usernameMin}
          maxlength={LIMITS.usernameMax}
          pattern="[A-Za-z0-9._\-]+"
        />
        <small class="muted">Wird anderen angezeigt, wenn du Quizze teilst. Keine echten Namen nötig.</small>
      </label>
      <PasswordField bind:value={password} {username} />
      <PasswordField bind:value={repeat} label="Passwort wiederholen" check={false} />
      {#if error}<p class="error-text" role="alert">{error}</p>{/if}
      <button class="btn btn-primary btn-lg" disabled={busy || !username || !password || !repeat}>
        {busy ? 'Erstelle Konto…' : 'Konto erstellen'}
      </button>
    </form>
    <p class="muted">Schon ein Konto? <a href="/login">Anmelden</a></p>
  {/if}
</AuthCard>
