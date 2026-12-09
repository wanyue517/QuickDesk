<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { useAppStore } from '@/stores/useAppStore'
import { cn } from '@/utils/cn'

const appStore = useAppStore()
</script>

<template>
  <div
    aria-live="polite"
    class="pointer-events-none fixed bottom-2.5 left-[calc(var(--app-rail-width)+12px)] right-3 z-40 flex flex-col items-center gap-1.5"
  >
    <div
      v-for="toast in appStore.toasts"
      :key="toast.id"
      :class="
        cn(
          'pointer-events-auto max-w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[var(--radius)] border shadow-md text-[12px] leading-[17px]',
          'bg-popover text-popover-foreground border-border',
          toast.variant === 'destructive' && 'border-destructive/50 text-destructive',
          toast.variant === 'warning' && 'border-warning/50 text-warning',
          toast.variant === 'success' && 'border-success/50 text-success'
        )
      "
    >
      <span class="truncate">{{ toast.message }}</span>
      <button
        v-if="toast.secondaryAction"
        type="button"
        class="shrink-0 font-medium text-primary hover:underline cursor-pointer"
        @click="toast.secondaryAction.onClick(); appStore.dismissToast(toast.id)"
      >
        {{ toast.secondaryAction.label }}
      </button>
      <button
        v-if="toast.action"
        type="button"
        class="shrink-0 font-medium text-primary hover:underline cursor-pointer"
        @click="toast.action.onClick(); appStore.dismissToast(toast.id)"
      >
        {{ toast.action.label }}
      </button>
      <button
        type="button"
        aria-label="关闭提示"
        class="shrink-0 text-muted-foreground hover:text-foreground cursor-pointer"
        @click="appStore.dismissToast(toast.id)"
      >
        <X class="w-3.5 h-3.5" :stroke-width="1.75" />
      </button>
    </div>
  </div>
</template>
