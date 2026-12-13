<script lang="ts">
  // Lightweight CSS confetti, without canvas or a library.
  const colors = ['#c6f432', '#ea580c', '#7c3aed', '#0d9488', '#db2777', '#facc15', '#38bdf8'];
  const pieces = Array.from({ length: 90 }, (_, i) => ({
    left: Math.random() * 100,
    delay: Math.random() * 3,
    duration: 3 + Math.random() * 3,
    color: colors[i % colors.length],
    size: 6 + Math.random() * 8,
    drift: (Math.random() - 0.5) * 200,
    round: Math.random() > 0.6,
  }));
</script>

<div class="confetti" aria-hidden="true">
  {#each pieces as p, i (i)}
    <span
      style:left="{p.left}%"
      style:width="{p.size}px"
      style:height="{p.round ? p.size : p.size * 0.45}px"
      style:background={p.color}
      style:border-radius={p.round ? '50%' : '2px'}
      style:animation-delay="{p.delay}s"
      style:animation-duration="{p.duration}s"
      style:--drift="{p.drift}px"
    ></span>
  {/each}
</div>

<style>
  .confetti {
    position: fixed;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    z-index: 1;
  }
  span {
    position: absolute;
    top: -20px;
    animation: fall linear infinite;
    opacity: 0.9;
  }
  @keyframes fall {
    to {
      transform: translate(var(--drift), 110vh) rotate(720deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .confetti {
      display: none;
    }
  }
</style>
