<script lang="ts">
  let { side, label, onclick }: {
    side: "left" | "right" | "bottom";
    label: string;
    onclick: () => void;
  } = $props();
</script>

<button type="button" class="hint" data-dock-hint={side} aria-label={label} {onclick}></button>

<style>
  .hint {
    position: absolute;
    z-index: 4;
    top: clamp(18px, 5%, 48px);
    width: 26px;
    height: 104px;
    padding: 0;
    border: 0;
    background: transparent;
    pointer-events: auto;
    cursor: pointer;
    color: var(--fg-1);
  }
  .hint::before, .hint::after {
    content: "";
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
  }
  .hint::before {
    width: 10px;
    height: 78px;
    background: color-mix(in srgb, var(--surface-raised-solid) 76%, transparent);
    box-shadow: var(--glass-edge);
  }
  .hint::after {
    width: 2px;
    height: 42px;
    background: currentColor;
    border-radius: 999px;
    opacity: .72;
  }
  .hint:hover::after, .hint:focus-visible::after { opacity: 1; }
  [data-dock-hint="left"], [data-dock-hint="left"]::before { left: 0; border-radius: 0 9px 9px 0; }
  [data-dock-hint="right"], [data-dock-hint="right"]::before { right: 0; border-radius: 9px 0 0 9px; }
  [data-dock-hint="left"]::after { left: 3px; }
  [data-dock-hint="right"]::after { right: 3px; }
  [data-dock-hint="bottom"] {
    top: auto;
    bottom: 0;
    left: 50%;
    transform: translateX(-50%);
    width: 120px;
    height: 28px;
  }
  [data-dock-hint="bottom"]::before, [data-dock-hint="bottom"]::after {
    top: auto;
    left: 50%;
    transform: translateX(-50%);
    bottom: 0;
    width: 78px;
    height: 10px;
    border-radius: 9px 9px 0 0;
  }
  [data-dock-hint="bottom"]::after { bottom: 3px; width: 42px; height: 2px; }
  @media (pointer: coarse) {
    .hint { min-width: 44px; min-height: 44px; }
  }
</style>
