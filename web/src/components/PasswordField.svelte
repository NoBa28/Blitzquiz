<script lang="ts">
  import { passwordProblem } from '../../../shared/types.ts';

  let {
    value = $bindable(''),
    label = 'Passwort',
    username = '',
    autocomplete = 'new-password',
    check = true,
  }: { value?: string; label?: string; username?: string; autocomplete?: AutoFill; check?: boolean } = $props();

  let visible = $state(false);
  const id = `pw-${Math.random().toString(36).slice(2)}`;
  const problem = $derived(check && value ? passwordProblem(value, username) : null);
</script>

<div class="field">
  <label for={id}>{label}</label>
  <div class="wrap">
    <input
      {id}
      class="input"
      type={visible ? 'text' : 'password'}
      bind:value
      {autocomplete}
      required
      maxlength="256"
      spellcheck="false"
      autocapitalize="off"
      aria-describedby={check ? `${id}-hint` : undefined}
      aria-invalid={!!problem}
    />
    <button type="button" class="toggle" onclick={() => (visible = !visible)} aria-pressed={visible}>
      {visible ? 'Verbergen' : 'Zeigen'}
    </button>
  </div>
  {#if check}
    <small id="{id}-hint" class:bad={!!problem} class:good={value && !problem}>
      {problem ?? (value ? '✓ Passwort erfüllt die Regeln' : 'Mind. 10 Zeichen. Tipp: mehrere Wörter, z. B. «Velo-Tisch-Regen-7».')}
    </small>
  {/if}
</div>

<style>
  .field {
    display: grid;
    gap: 0.35em;
  }
  label {
    font-weight: 600;
    font-size: 0.9rem;
    color: var(--muted);
  }
  .wrap {
    position: relative;
  }
  .input {
    padding-right: 5.5rem;
  }
  .toggle {
    position: absolute;
    right: 0.35rem;
    top: 50%;
    translate: 0 -50%;
    padding: 0.3em 0.6em;
    border: 0;
    border-radius: 8px;
    background: var(--surface-2);
    font-size: 0.8rem;
    font-weight: 700;
    cursor: pointer;
  }
  small {
    color: var(--muted);
    font-size: 0.82rem;
  }
  small.bad {
    color: #fcd34d;
  }
  small.good {
    color: var(--good-2);
  }
</style>
