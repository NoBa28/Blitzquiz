<script lang="ts">
  import { encode } from 'uqr';

  let { value, label = 'QR-Code' }: { value: string; label?: string } = $props();

  // Build one path from the modules: a single <path>, scales losslessly
  const qr = $derived.by(() => {
    const { data, size } = encode(value, { ecc: 'M', border: 2 });
    let d = '';
    data.forEach((row, y) =>
      row.forEach((on, x) => {
        if (on) d += `M${x} ${y}h1v1h-1z`;
      }),
    );
    return { d, size };
  });
</script>

<svg viewBox="0 0 {qr.size} {qr.size}" role="img" aria-label={label} shape-rendering="crispEdges">
  <rect width={qr.size} height={qr.size} fill="#fff" />
  <path d={qr.d} fill="#0b1020" />
</svg>

<style>
  svg {
    display: block;
    width: 100%;
    height: auto;
    border-radius: 12px;
  }
</style>
