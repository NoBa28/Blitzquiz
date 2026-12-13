<script lang="ts">
  import { onMount } from 'svelte';
  import type { Visibility } from '../../../shared/types.ts';
  import { api, copyText, downloadExport, shareUrl } from '../lib/api.ts';
  import { navigate } from '../lib/router.svelte.ts';

  let {
    id,
    title,
    visibility = $bindable(),
    onclose,
  }: { id: string; title: string; visibility: Visibility; onclose: () => void } = $props();

  let dialog = $state<HTMLDialogElement>();
  let copied = $state(false);
  let error = $state('');
  let shareInput = $state<HTMLInputElement | null>(null);
  const share = $derived(shareUrl(id));

  onMount(() => dialog?.showModal());

  async function copy() {
    if (await copyText(share)) {
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } else {
      shareInput?.select();
    }
  }

  async function exportQuiz() {
    error = '';
    await downloadExport(id, title).catch((err: Error) => (error = err.message));
  }

  async function remove() {
    if (!confirm(`«${title}» endgültig löschen? Das kann nicht rückgängig gemacht werden.`)) return;
    try {
      await api.deleteQuiz(id);
      dialog?.close();
      navigate('/quizzes');
    } catch (err) {
      error = (err as Error).message;
    }
  }
</script>

<dialog bind:this={dialog} onclose={onclose} aria-labelledby="share-title">
  <div class="head">
    <h2 id="share-title">Teilen</h2>
    <button class="btn btn-ghost btn-icon btn-sm" onclick={() => dialog?.close()} aria-label="Schliessen">✕</button>
  </div>

  <fieldset class="choice">
    <legend class="sr-only">Sichtbarkeit</legend>
    <label class:on={visibility === 'private'}>
      <input type="radio" bind:group={visibility} value="private" />
      <span><strong>🔒 Privat</strong><small>Nur du kannst das Quiz sehen, bearbeiten und leiten.</small></span>
    </label>
    <label class:on={visibility === 'link'}>
      <input type="radio" bind:group={visibility} value="link" />
      <span>
        <strong>🔗 Mit Link teilen</strong>
        <small>Angemeldete Personen mit dem Link können es leiten und eine eigene Kopie erstellen.</small>
      </span>
    </label>
  </fieldset>

  {#if visibility === 'link'}
    <section>
      <div class="copy-row">
        <input class="input" readonly value={share} bind:this={shareInput} onfocus={(e) => e.currentTarget.select()} aria-label="Teilen-Link" />
        <button class="btn btn-primary" onclick={copy}>{copied ? '✓ Kopiert' : 'Kopieren'}</button>
      </div>
      <p class="muted warn">
        ⚠️ Über eine Kopie sind auch die Lösungen sichtbar. Schick den Link an andere Spielleiter, nicht an Mitspielende –
        die brauchen nur die PIN.
      </p>
    </section>
  {/if}

  <section class="row wrap footer">
    <button class="btn" onclick={exportQuiz}>Als Datei exportieren</button>
    <button class="btn btn-danger" onclick={remove}>Quiz löschen</button>
  </section>
  {#if error}<p class="error-text">{error}</p>{/if}
</dialog>

<style>
  dialog {
    width: min(560px, calc(100vw - 2rem));
    max-height: calc(100dvh - 2rem);
    padding: clamp(1rem, 4vw, 1.5rem);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--bg-2);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.6);
    backdrop-filter: blur(3px);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
  }
  .choice {
    display: grid;
    gap: 0.5rem;
    margin: 1rem 0 0;
    padding: 0;
    border: 0;
  }
  .choice label {
    display: flex;
    gap: 0.75rem;
    align-items: flex-start;
    padding: 0.75rem;
    border: 2px solid var(--border);
    border-radius: 14px;
    cursor: pointer;
  }
  .choice label.on {
    border-color: var(--accent);
    background: rgb(198 244 50 / 0.06);
  }
  .choice input {
    margin-top: 0.25rem;
    accent-color: var(--accent);
  }
  .choice span {
    display: flex;
    flex-direction: column;
  }
  .choice small {
    color: var(--muted);
  }
  section {
    margin-top: 1rem;
  }
  .copy-row {
    display: flex;
    gap: 0.5rem;
  }
  .copy-row .input {
    flex: 1;
    min-width: 0;
    font-family: var(--mono);
    font-size: 0.85rem;
  }
  .warn {
    margin: 0.6rem 0 0;
    font-size: 0.85rem;
  }
  .footer {
    padding-top: 1rem;
    border-top: 1px solid var(--border);
  }
</style>
