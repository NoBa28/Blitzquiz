<script lang="ts">
  // Every answer has a color AND a symbol – so it stays distinguishable with color vision deficiency.
  let { index, size = '1em' }: { index: number; size?: string } = $props();
  const names = ['Blitz', 'Stern', 'Herz', 'Mond'];
</script>

<svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="currentColor">
  {#if index === 0}
    <path d="M13.5 1.5 4 13.5h6.5L9 22.5l10-12.5h-6.5z" />
  {:else if index === 1}
    <path d="m12 2 2.9 6.26 6.85.75-5.1 4.64 1.41 6.75L12 16.98 5.94 20.4l1.41-6.75-5.1-4.64 6.85-.75z" />
  {:else if index === 2}
    <path d="M12 21.2 3.9 13.4A5.3 5.3 0 0 1 12 6.6a5.3 5.3 0 0 1 8.1 6.8z" />
  {:else}
    <path d="M20.5 14.6A9 9 0 0 1 9.4 3.5a.6.6 0 0 0-.8-.7A9.6 9.6 0 1 0 21.2 15.4a.6.6 0 0 0-.7-.8z" />
  {/if}
  <title>{names[index] ?? ''}</title>
</svg>
