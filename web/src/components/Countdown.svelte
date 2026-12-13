<script lang="ts">
  // Ring countdown. deadline is a performance.now() timestamp.
  let {
    deadline,
    total,
    size = 'md',
    onTick,
  }: { deadline: number | null; total: number; size?: 'sm' | 'md' | 'lg'; onTick?: (sec: number) => void } =
    $props();

  let now = $state(performance.now());

  $effect(() => {
    if (deadline === null) return;
    let frame = 0;
    const loop = () => {
      now = performance.now();
      if (now < deadline!) frame = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(frame);
  });

  const remaining = $derived(deadline === null ? 0 : Math.max(0, deadline - now));
  const seconds = $derived(Math.ceil(remaining / 1000));
  const fraction = $derived(total > 0 ? Math.min(1, remaining / (total * 1000)) : 0);

  let lastSecond = -1;
  $effect(() => {
    if (seconds !== lastSecond) {
      lastSecond = seconds;
      onTick?.(seconds);
    }
  });
</script>

<div class="countdown {size}" class:urgent={seconds <= 5 && seconds > 0} role="timer" aria-label="{seconds} Sekunden übrig">
  <svg viewBox="0 0 100 100" aria-hidden="true">
    <circle cx="50" cy="50" r="44" class="track" />
    <circle cx="50" cy="50" r="44" class="bar" pathLength="100" style:stroke-dashoffset={100 - fraction * 100} />
  </svg>
  <span>{seconds}</span>
</div>

<style>
  .countdown {
    position: relative;
    display: grid;
    place-items: center;
    width: 64px;
    aspect-ratio: 1;
    flex: none;
  }
  .countdown.sm {
    width: 46px;
  }
  .countdown.lg {
    width: clamp(72px, 11vmin, 140px);
  }
  svg {
    position: absolute;
    inset: 0;
    transform: rotate(-90deg);
  }
  circle {
    fill: none;
    stroke-width: 9;
  }
  .track {
    stroke: var(--surface-2);
    fill: rgb(0 0 0 / 0.3);
  }
  .bar {
    stroke: var(--accent);
    stroke-linecap: round;
    stroke-dasharray: 100;
  }
  .urgent .bar {
    stroke: var(--bad-2);
  }
  span {
    position: relative;
    font-weight: 900;
    font-variant-numeric: tabular-nums;
    font-size: 1.35rem;
  }
  .sm span {
    font-size: 1rem;
  }
  .lg span {
    font-size: clamp(1.6rem, 4vmin, 3rem);
  }
  .urgent span {
    animation: pulse 1s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      transform: scale(1.15);
    }
  }
</style>
