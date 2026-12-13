<script lang="ts">
  import { onMount } from 'svelte';
  import AppHeader from '../components/AppHeader.svelte';
  import PasswordField from '../components/PasswordField.svelte';
  import { api } from '../lib/api.ts';
  import { auth } from '../lib/auth.svelte.ts';
  import { navigate } from '../lib/router.svelte.ts';

  let ready = $state(false);
  let current = $state('');
  let next = $state('');
  let repeat = $state('');
  let pwMsg = $state<{ ok: boolean; text: string } | null>(null);
  let delPassword = $state('');
  let delError = $state('');
  let busy = $state(false);

  onMount(async () => {
    ready = await auth.require();
  });

  async function changePassword(e: SubmitEvent) {
    e.preventDefault();
    if (next !== repeat) {
      pwMsg = { ok: false, text: 'Die neuen Passwörter stimmen nicht überein.' };
      return;
    }
    busy = true;
    try {
      await api.changePassword(current, next);
      pwMsg = { ok: true, text: 'Passwort geändert. Andere Geräte wurden abgemeldet.' };
      current = next = repeat = '';
    } catch (err) {
      pwMsg = { ok: false, text: (err as Error).message };
    } finally {
      busy = false;
    }
  }

  async function logoutAll() {
    if (!confirm('Auf allen Geräten abmelden (auch auf diesem)?')) return;
    await api.logoutAll().catch(() => {});
    auth.set(null);
    navigate('/login');
  }

  async function deleteAccount(e: SubmitEvent) {
    e.preventDefault();
    if (!confirm('Konto und ALLE deine Quizze endgültig löschen? Das kann nicht rückgängig gemacht werden.')) return;
    busy = true;
    delError = '';
    try {
      await api.deleteAccount(delPassword);
      auth.set(null);
      navigate('/');
    } catch (err) {
      delError = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<AppHeader />

{#if ready && auth.user}
  <main class="page narrow">
    <h1>Konto & Sicherheit</h1>
    <p class="muted">Angemeldet als <strong>{auth.user.username}</strong>{auth.user.role === 'admin' ? ' (Admin)' : ''}.</p>

    <section class="card stack">
      <h2>Passwort ändern</h2>
      <form class="stack" onsubmit={changePassword}>
        <PasswordField bind:value={current} label="Aktuelles Passwort" autocomplete="current-password" check={false} />
        <PasswordField bind:value={next} label="Neues Passwort" username={auth.user.username} />
        <PasswordField bind:value={repeat} label="Neues Passwort wiederholen" check={false} />
        {#if pwMsg}<p class={pwMsg.ok ? 'ok-text' : 'error-text'} role="status">{pwMsg.text}</p>{/if}
        <button class="btn btn-primary" disabled={busy || !current || !next || !repeat}>Passwort ändern</button>
      </form>
    </section>

    <section class="card stack">
      <h2>Sitzungen</h2>
      <p class="muted">Hast du dich auf einem fremden Gerät angemeldet? Hier beendest du alle Sitzungen auf einmal.</p>
      <button class="btn" onclick={logoutAll}>Überall abmelden</button>
    </section>

    <section class="card stack danger-zone">
      <h2>Konto löschen</h2>
      <p class="muted">Löscht dein Konto und alle deine Quizze sofort und endgültig. Laufende Spiele werden beendet.</p>
      <form class="stack" onsubmit={deleteAccount}>
        <PasswordField bind:value={delPassword} label="Zur Bestätigung: Passwort" autocomplete="current-password" check={false} />
        {#if delError}<p class="error-text" role="alert">{delError}</p>{/if}
        <button class="btn btn-danger" disabled={busy || !delPassword}>Konto endgültig löschen</button>
      </form>
    </section>
  </main>
{/if}

<style>
  .narrow {
    max-width: 640px;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  h1 {
    margin: 1rem 0 0;
  }
  h2 {
    margin: 0;
    font-size: 1.2rem;
  }
  p {
    margin: 0;
  }
  .ok-text {
    color: var(--good-2);
    font-weight: 600;
  }
  .danger-zone {
    border-color: rgb(239 68 68 / 0.35);
  }
</style>
