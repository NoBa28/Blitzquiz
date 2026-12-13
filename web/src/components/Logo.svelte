<script lang="ts">
  let { size = 'md' }: { size?: 'sm' | 'md' | 'lg' } = $props();
</script>

<span class="logo {size}">
  <span class="mark" aria-hidden="true">
    <svg viewBox="0 0 64 64"><path d="M36 6 14 36h14l-4 22 26-32H35z" fill="currentColor" /></svg>
  </span>
  <span class="word">Blitz<span>quiz</span></span>
</span>

<style>
  .logo {
    display: inline-flex;
    align-items: center;
    gap: 0.4em;
    font-weight: 900;
    letter-spacing: -0.03em;
    line-height: 1;
    font-size: 1.4rem;
  }
  .logo.sm {
    font-size: 1.1rem;
  }
  .logo.lg {
    font-size: clamp(2.2rem, 9vw, 3.6rem);
  }
  .mark {
    display: grid;
    place-items: center;
    width: 1.35em;
    height: 1.35em;
    border-radius: 0.35em;
    background: var(--accent);
    color: var(--accent-ink);
    transform: rotate(-6deg);
    box-shadow: 0 0.12em 0 #87a81c;
  }
  .mark svg {
    width: 78%;
    height: 78%;
  }
  .word span {
    color: var(--accent);
  }
</style>
