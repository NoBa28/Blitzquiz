<script lang="ts">
  import { onMount } from 'svelte';
  import type { AdminUser, InviteInfo } from '../../../shared/types.ts';
  import AppHeader from '../components/AppHeader.svelte';
  import Spinner from '../components/Spinner.svelte';
  import { api, copyText, type AdminQuiz } from '../lib/api.ts';
  import { auth } from '../lib/auth.svelte.ts';

  type Overview = Awaited<ReturnType<typeof api.adminOverview>>;
  type Tab = 'users' | 'invites' | 'quizzes';

  let ready = $state(false);
  let tab = $state<Tab>('users');
  let overview = $state<Overview | null>(null);
  let users = $state<AdminUser[] | null>(null);
  let invites = $state<InviteInfo[] | null>(null);
  let quizzes = $state<AdminQuiz[] | null>(null);
  let error = $state('');
  let filter = $state('');
  let link = $state<{ label: string; url: string } | null>(null);
  let copied = $state(false);
  let inviteUses = $state(1);
  let inviteDays = $state(7);
  let inviteNote = $state('');

  const q = $derived(filter.trim().toLowerCase());
  const shownUsers = $derived((users ?? []).filter((u) => !q || u.username.toLowerCase().includes(q)));
  const shownQuizzes = $derived(
    (quizzes ?? []).filter((x) => !q || x.title.toLowerCase().includes(q) || x.ownerName.toLowerCase().includes(q) || x.id === filter.trim()),
  );

  async function run(fn: () => Promise<unknown>) {
    error = '';
    try {
      await fn();
    } catch (err) {
      error = (err as Error).message;
    }
  }

  const loadAll = () =>
    run(async () => {
      [overview, users, invites, quizzes] = await Promise.all([
        api.adminOverview(),
        api.adminUsers(),
        api.adminInvites(),
        api.adminQuizzes(),
      ]);
    });

  onMount(async () => {
    ready = await auth.require('admin');
    if (ready) await loadAll();
  });

  function showLink(label: string, url: string) {
    link = { label, url };
    copied = false;
  }

  async function copyLink() {
    if (link && (await copyText(link.url))) copied = true;
  }

  const toggleDisabled = (u: AdminUser) =>
    run(async () => {
      if (!u.disabled && !confirm(`${u.username} sperren? Alle Sitzungen und Spiele werden beendet.`)) return;
      await api.adminUpdateUser(u.id, { disabled: !u.disabled });
      users = await api.adminUsers();
    });

  const toggleAdmin = (u: AdminUser) =>
    run(async () => {
      const role = u.role === 'admin' ? 'user' : 'admin';
      if (!confirm(role === 'admin' ? `${u.username} zum Admin machen?` : `${u.username} die Admin-Rechte entziehen?`)) return;
      await api.adminUpdateUser(u.id, { role });
      users = await api.adminUsers();
    });

  const deleteUser = (u: AdminUser) =>
    run(async () => {
      if (!confirm(`${u.username} und alle ${u.quizCount} Quizze endgültig löschen?`)) return;
      await api.adminDeleteUser(u.id);
      await loadAll();
    });

  const resetLink = (u: AdminUser) =>
    run(async () => {
      const { url } = await api.adminResetLink(u.id);
      showLink(`Passwort-Link für ${u.username} (24 h gültig, einmalig)`, url);
    });

  const createInvite = (e: SubmitEvent) => {
    e.preventDefault();
    return run(async () => {
      const { url } = await api.adminCreateInvite({ uses: inviteUses, days: inviteDays, note: inviteNote });
      showLink(`Einladungslink (${inviteUses}× verwendbar, ${inviteDays} Tage gültig)`, url);
      inviteNote = '';
      invites = await api.adminInvites();
    });
  };

  const deleteInvite = (i: InviteInfo) =>
    run(async () => {
      await api.adminDeleteInvite(i.id);
      invites = await api.adminInvites();
    });

  const deleteQuiz = (x: AdminQuiz) =>
    run(async () => {
      if (!confirm(`«${x.title}» von ${x.ownerName} endgültig löschen?`)) return;
      await api.deleteQuiz(x.id);
      quizzes = await api.adminQuizzes();
    });

  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('de-CH') : '–');
  const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  const REG: Record<string, string> = { open: 'offen für alle', invite: 'nur mit Einladung', closed: 'geschlossen' };
</script>

<AppHeader />

{#if ready}
  <main class="page">
    <h1>Verwaltung</h1>
    {#if overview}
      <div class="stats">
        <div class="card"><strong>{overview.users}</strong><span>Benutzer (max. {overview.limits.maxUsers})</span></div>
        <div class="card"><strong>{overview.quizzes}</strong><span>Quizze (max. {overview.limits.maxQuizzes})</span></div>
        <div class="card"><strong>{mb(overview.mediaBytes)}</strong><span>Bilder (max. {mb(overview.limits.maxMediaBytes)})</span></div>
        <div class="card"><strong>{overview.games}</strong><span>laufende Spiele</span></div>
      </div>
      <p class="muted">Registrierung: <strong>{REG[overview.registration]}</strong> (Einstellung <code>REGISTRATION</code>)</p>
    {/if}

    {#if error}<p class="error-text" role="alert">{error}</p>{/if}

    {#if link}
      <div class="card link-box" role="status">
        <strong>{link.label}</strong>
        <div class="row">
          <input class="input mono" readonly value={link.url} onfocus={(e) => e.currentTarget.select()} aria-label="Link" />
          <button class="btn btn-primary" onclick={copyLink}>{copied ? '✓ Kopiert' : 'Kopieren'}</button>
          <button class="btn btn-ghost btn-icon" onclick={() => (link = null)} aria-label="Schliessen">✕</button>
        </div>
        <small class="muted">Wird nur jetzt angezeigt. Gib den Link nur der betroffenen Person weiter.</small>
      </div>
    {/if}

    <div class="tabs" role="tablist">
      <button role="tab" aria-selected={tab === 'users'} class:active={tab === 'users'} onclick={() => (tab = 'users')}>Benutzer</button>
      <button role="tab" aria-selected={tab === 'invites'} class:active={tab === 'invites'} onclick={() => (tab = 'invites')}>Einladungen</button>
      <button role="tab" aria-selected={tab === 'quizzes'} class:active={tab === 'quizzes'} onclick={() => (tab = 'quizzes')}>Alle Quizze</button>
    </div>

    {#if tab !== 'invites'}
      <input class="input search" placeholder="Suchen…" bind:value={filter} aria-label="Suchen" />
    {/if}

    {#if !users || !invites || !quizzes}
      <Spinner />
    {:else if tab === 'users'}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Benutzer</th><th>Quizze</th><th>Bilder</th><th>Erstellt</th><th>Letzter Login</th><th></th></tr></thead>
          <tbody>
            {#each shownUsers as u (u.id)}
              <tr class:off={u.disabled}>
                <td>
                  <strong>{u.username}</strong>
                  {#if u.role === 'admin'}<span class="badge">Admin</span>{/if}
                  {#if u.disabled}<span class="badge badge-warn">gesperrt</span>{/if}
                </td>
                <td>{u.quizCount}</td>
                <td>{mb(u.mediaBytes)}</td>
                <td>{date(u.createdAt)}</td>
                <td>{date(u.lastLoginAt)}</td>
                <td class="actions">
                  {#if u.id !== auth.user?.id}
                    <button class="btn btn-sm" onclick={() => resetLink(u)}>Passwort-Link</button>
                    <button class="btn btn-sm" onclick={() => toggleAdmin(u)}>{u.role === 'admin' ? 'Admin entziehen' : 'Zum Admin'}</button>
                    <button class="btn btn-sm" onclick={() => toggleDisabled(u)}>{u.disabled ? 'Entsperren' : 'Sperren'}</button>
                    <button class="btn btn-sm btn-danger" onclick={() => deleteUser(u)}>Löschen</button>
                  {:else}
                    <span class="muted">Das bist du</span>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else if tab === 'invites'}
      <form class="card invite-form" onsubmit={createInvite}>
        <label class="field">Verwendungen<input class="input" type="number" min="1" max="1000" bind:value={inviteUses} /></label>
        <label class="field">Gültig (Tage)<input class="input" type="number" min="1" max="90" bind:value={inviteDays} /></label>
        <label class="field grow">Notiz (optional)<input class="input" maxlength="100" bind:value={inviteNote} placeholder="z. B. Lehrerteam" /></label>
        <button class="btn btn-primary">Einladung erstellen</button>
      </form>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Notiz</th><th>Übrig</th><th>Erstellt</th><th>Gültig bis</th><th></th></tr></thead>
          <tbody>
            {#each invites as i (i.id)}
              <tr>
                <td>{i.note || '–'}</td>
                <td>{i.usesLeft}</td>
                <td>{date(i.createdAt)}</td>
                <td>{date(i.expiresAt)}</td>
                <td class="actions"><button class="btn btn-sm btn-danger" onclick={() => deleteInvite(i)}>Widerrufen</button></td>
              </tr>
            {:else}
              <tr><td colspan="5" class="muted">Keine aktiven Einladungen.</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Titel</th><th>Von</th><th>Fragen</th><th>Sichtbarkeit</th><th>Geändert</th><th></th></tr></thead>
          <tbody>
            {#each shownQuizzes as x (x.id)}
              <tr>
                <td><a href="/edit/{x.id}">{x.title || 'Ohne Titel'}</a></td>
                <td>{x.ownerName}</td>
                <td>{x.questionCount}</td>
                <td>{x.visibility === 'link' ? 'per Link geteilt' : 'privat'}</td>
                <td>{date(x.updatedAt)}</td>
                <td class="actions"><button class="btn btn-sm btn-danger" onclick={() => deleteQuiz(x)}>Löschen</button></td>
              </tr>
            {:else}
              <tr><td colspan="6" class="muted">Keine Quizze.</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </main>
{/if}

<style>
  h1 {
    margin: 1rem 0;
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
    gap: 0.75rem;
    margin-bottom: 0.75rem;
  }
  .stats .card {
    display: flex;
    flex-direction: column;
    padding: 1rem;
  }
  .stats strong {
    font-size: 1.5rem;
  }
  .stats span {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .link-box {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 1rem 0;
    border-color: var(--accent);
  }
  .link-box .input {
    flex: 1;
    min-width: 0;
  }
  .mono {
    font-family: var(--mono);
    font-size: 0.85rem;
  }
  .tabs {
    display: flex;
    gap: 0.25rem;
    margin: 1.25rem 0 1rem;
    border-bottom: 1px solid var(--border);
    overflow-x: auto;
  }
  .tabs button {
    padding: 0.6rem 1rem;
    border: 0;
    border-bottom: 3px solid transparent;
    background: none;
    color: var(--muted);
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
  }
  .tabs button.active {
    color: var(--text);
    border-bottom-color: var(--accent);
  }
  .search {
    max-width: 360px;
    margin-bottom: 1rem;
  }
  .invite-form {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 0.75rem;
    margin-bottom: 1rem;
  }
  .invite-form .field {
    width: 140px;
  }
  .invite-form .grow {
    flex: 1;
    min-width: 200px;
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.95rem;
  }
  th,
  td {
    padding: 0.6rem 0.5rem;
    border-bottom: 1px solid var(--border);
    text-align: left;
    vertical-align: middle;
  }
  th {
    color: var(--muted);
    font-size: 0.78rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    white-space: nowrap;
  }
  tr.off td {
    opacity: 0.55;
  }
  .actions {
    text-align: right;
    white-space: nowrap;
  }
  .actions .btn + .btn {
    margin-left: 0.25rem;
  }
  .badge {
    margin-left: 0.35rem;
  }
</style>
