<script setup lang="ts">
import Hint from './Hint.vue'

/*
 * Something is still being worked out: what (the slot), with a bar running
 * under it. Shows after a moment, so what is done at once does not flash.
 */
</script>

<template>
  <div class="loading" role="status">
    <Hint><slot /></Hint>
    <span class="loading__bar" aria-hidden="true" />
  </div>
</template>

<style lang="scss" scoped>
@use '../../styles/brutalist/_variables' as *;

.loading {
  display: grid;
  gap: $space-1;
  animation: loading-show 0.15s 0.15s backwards;
}

.loading__bar {
  position: relative;
  height: 6px;
  overflow: hidden;
  border: $border-thin solid var(--ink);
  background: var(--card);

  &::after {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: 30%;
    background: var(--ink);
    animation: loading-run 1.2s ease-in-out infinite;
  }
}

@keyframes loading-show {
  from {
    opacity: 0;
  }
}

@keyframes loading-run {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(334%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .loading__bar::after {
    width: 100%;
    opacity: 0.35;
    animation: none;
  }
}
</style>
