<script setup lang="ts">
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui'
import { cn } from '@/utils/cn'

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    description?: string
    contentClass?: string
  }>(),
  {
    description: undefined,
  }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()
</script>

<template>
  <DialogRoot :open="open" @update:open="emit('update:open', $event)">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-foreground/25" />
      <DialogContent
        :class="
          cn(
            'fixed left-1/2 top-1/2 z-50 w-[min(380px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2',
            'rounded-[var(--app-popover-radius)] bg-popover text-popover-foreground border border-border shadow-lg p-4 outline-none',
            props.contentClass
          )
        "
      >
        <DialogTitle class="text-[14px] leading-[20px] font-semibold text-foreground">
          {{ title }}
        </DialogTitle>
        <DialogDescription v-if="description" class="mt-1.5 text-[12px] leading-[18px] text-muted-foreground">
          {{ description }}
        </DialogDescription>
        <div class="mt-3">
          <slot />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
