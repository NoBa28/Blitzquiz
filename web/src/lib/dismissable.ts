// Svelte action for dropdown menus (<details>): closes on Esc, on a click outside and after choosing an option.
// Only one such menu is open at a time.
//   <details use:dismissable> <summary>…</summary> <div>…menu…</div> </details>

const openMenus = new Set<HTMLDetailsElement>();

export function dismissable(node: HTMLDetailsElement) {
  const summary = () => node.querySelector('summary');
  const close = (focusSummary = false) => {
    if (!node.open) return;
    node.open = false;
    if (focusSummary) summary()?.focus();
  };

  const onToggle = () => {
    if (node.open) {
      for (const other of openMenus) if (other !== node) other.open = false;
      openMenus.add(node);
      // Move focus into the menu so that it can be used with the keyboard
      queueMicrotask(() => node.querySelector<HTMLElement>('summary ~ * a, summary ~ * button')?.focus());
    } else {
      openMenus.delete(node);
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (node.open && !node.contains(e.target as Node)) close();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && node.open) {
      e.preventDefault();
      close(true);
    }
  };

  // Close after choosing an option (after the option's own click handler)
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element;
    if (node.open && !target.closest('summary') && target.closest('a, button')) setTimeout(() => close(), 0);
  };

  // Focus leaves the menu (Tab) → close
  const onFocusOut = (e: FocusEvent) => {
    if (node.open && e.relatedTarget && !node.contains(e.relatedTarget as Node)) close();
  };

  node.addEventListener('toggle', onToggle);
  node.addEventListener('click', onClick);
  node.addEventListener('focusout', onFocusOut);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('keydown', onKeyDown);

  return {
    destroy() {
      openMenus.delete(node);
      node.removeEventListener('toggle', onToggle);
      node.removeEventListener('click', onClick);
      node.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    },
  };
}
