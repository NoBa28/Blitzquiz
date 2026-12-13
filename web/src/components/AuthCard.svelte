<script lang="ts">
  import type { Snippet } from 'svelte';
  import Logo from './Logo.svelte';

  let { title, children }: { title: string; children: Snippet } = $props();
</script>

<main class="center-screen">
  <div class="auth">
    <a href="/" class="home" aria-label="Zur Startseite"><Logo /></a>
    <div class="card stack box">
      <h1>{title}</h1>
      {@render children()}
    </div>
  </div>
</main>

<style>
  .auth {
    width: min(100%, 420px);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1.5rem;
  }
  .home {
    color: inherit;
    text-decoration: none;
  }
  .box {
    width: 100%;
    box-shadow: var(--shadow);
  }
  h1 {
    margin: 0;
    font-size: 1.6rem;
  }
  .box :global(p) {
    margin: 0;
  }
</style>
