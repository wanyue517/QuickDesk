<script setup lang="ts">
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuRoot,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from 'reka-ui'
import { cn } from '@/utils/cn'

export interface ContextActionItem {
  id: string
  label: string
  shortcut?: string
  destructive?: boolean
  disabled?: boolean
  dividerBefore?: boolean
}

defineProps<{
  items: ContextActionItem[]
}>()

const emit = defineEmits<{
  select: [id: string]
}>()
</script>

<template>
  <ContextMenuRoot>
    <ContextMenuTrigger as-child>
      <slot />
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent
        class="z-50 min-w-[168px] rounded-[var(--app-popover-radius)] bg-popover text-popover-foreground border border-border/90 shadow-lg p-1.5 outline-none"
      >
        <template v-for="item in items" :key="item.id">
          <ContextMenuSeparator
            v-if="item.dividerBefore"
            class="my-1 h-px bg-border"
          />
          <ContextMenuItem
            :disabled="item.disabled"
            :class="
              cn(
                'flex items-center justify-between gap-3 px-2.5 py-2 text-[14px] leading-[20px] rounded-[var(--radius)] cursor-pointer select-none outline-none',
                'data-[highlighted]:bg-muted data-[disabled]:opacity-40 data-[disabled]:pointer-events-none',
                item.destructive && 'text-destructive data-[highlighted]:bg-destructive/10'
              )
            "
            @select="emit('select', item.id)"
          >
            <span>{{ item.label }}</span>
            <span v-if="item.shortcut" class="text-[12px] text-muted-foreground tabular-nums">
              {{ item.shortcut }}
            </span>
          </ContextMenuItem>
        </template>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
