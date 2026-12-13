<script lang="ts">
  import type { Snippet } from 'svelte';
  import Logo from './Logo.svelte';
  import { api } from '../lib/api.ts';
  import { auth } from '../lib/auth.svelte.ts';
  import { navigate } from '../lib/router.svelte.ts';
  import { dismissable } from '../lib/dismissable.ts';

  let { children }: { children?: Snippet } = $props();
  let menu = $state<HTMLDetailsElement>();

  async function logout() {
    menu?.removeAttribute('open');
    await api.logout().catch(() => {});
    auth.set(null);
    navigate('/');
  }

  const close = () => menu?.removeAttribute('open');
</script>

<header class="app-header">
  <a href="/" class="brand" aria-label="Zur Startseite"><Logo size="sm" /></a>
  <div class="slot">{@render children?.()}</div>
  {#if auth.user}
    <details class="user" bind:this={menu} use:dismissable>
      <summary class="btn btn-ghost btn-sm" aria-label="Kontomenü">
        <span class="avatar" aria-hidden="true">{auth.user.username.slice(0, 1).toUpperCase()}</span>
        <span class="uname">{auth.user.username}</span>
      </summary>
      <nav class="menu card" aria-label="Konto">
        <a class="btn btn-ghost" href="/quizzes" onclick={close}>Meine Quizze</a>
        <a class="btn btn-ghost" href="/account" onclick={close}>Konto & Sicherheit</a>
        {#if auth.user.role === 'admin'}
          <a class="btn btn-ghost" href="/admin" onclick={close}>Verwaltung</a>
        {/if}
        <button class="btn btn-ghost" onclick={logout}>Abmelden</button>
      </nav>
    </details>
  {:else if auth.ready}
    <a class="btn btn-ghost btn-sm" href="/login">Anmelden</a>
  {/if}
</header>

<style>
  .app-header {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 57px;
    padding: calc(0.5rem + var(--safe-top)) calc(1rem + var(--safe-right)) 0.5rem calc(1rem + var(--safe-left));
    background: rgb(11 16 32 / 0.85);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border);
  }
  .brand {
    color: inherit;
    text-decoration: none;
    flex: none;
  }
  .slot {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.5rem;
  }
  .user {
    position: relative;
  }
  .user summary {
    list-style: none;
  }
  .user summary::-webkit-details-marker {
    display: none;
  }
  .avatar {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--accent-ink);
    font-weight: 900;
  }
  .uname {
    max-width: 12ch;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 0.4rem);
    display: flex;
    flex-direction: column;
    min-width: 210px;
    padding: 0.4rem;
    background: var(--bg-2);
    box-shadow: var(--shadow);
  }
  .menu .btn {
    justify-content: flex-start;
  }
  @media (max-width: 480px) {
    .uname {
      display: none;
    }
  }
</style>
