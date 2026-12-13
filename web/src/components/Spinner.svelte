<script lang="ts">
  let { label = 'Lädt…' }: { label?: string } = $props();
</script>

<span class="spinner" role="status" aria-label={label}></span>

<style>
  .spinner {
    display: inline-block;
    width: 2.2em;
    height: 2.2em;
    border-radius: 50%;
    border: 0.25em solid var(--surface-2);
    border-top-color: var(--accent);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
