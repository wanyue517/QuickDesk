<script setup lang="ts">
import { computed } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { cn } from '@/utils/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive'
export type ButtonSize = 'sm' | 'md' | 'icon'

const props = withDefaults(
  defineProps<{
    variant?: ButtonVariant
    size?: ButtonSize
    disabled?: boolean
    loading?: boolean
    type?: 'button' | 'submit' | 'reset'
    title?: string
    ariaLabel?: string
    class?: string
  }>(),
  {
    variant: 'secondary',
    size: 'sm',
    disabled: false,
    loading: false,
    type: 'button',
  }
)

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-primary-foreground shadow-2xs hover:opacity-92 active:scale-[0.98] border border-transparent',
  secondary:
    'bg-card text-foreground border border-input/90 shadow-2xs hover:bg-muted active:bg-secondary active:scale-[0.98]',
  ghost:
    'bg-transparent text-foreground border border-transparent hover:bg-muted/85 active:bg-secondary',
  destructive:
    'bg-destructive text-destructive-foreground shadow-2xs hover:opacity-92 active:scale-[0.98] border border-transparent',
}

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[13px] leading-[19px] gap-1.5 rounded-[var(--radius)]',
  md: 'h-9 px-4 text-[14px] leading-[20px] gap-2 rounded-[var(--radius)]',
  icon: 'h-8 w-8 p-0 rounded-[var(--radius)] shrink-0',
}

const classes = computed(() =>
  cn(
    'inline-flex items-center justify-center font-medium whitespace-nowrap shrink-0 transition-all duration-120 cursor-pointer select-none',
    'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1',
    'disabled:opacity-50 disabled:pointer-events-none',
    variantClasses[props.variant],
    sizeClasses[props.size],
    props.class
  )
)
</script>

<template>
  <button
    :type="type"
    :disabled="disabled || loading"
    :title="title"
    :aria-label="ariaLabel || title"
    :class="classes"
  >
    <Loader2 v-if="loading" class="w-3.5 h-3.5 animate-spin shrink-0" :stroke-width="1.75" />
    <slot />
  </button>
</template>
