<script setup lang="ts">
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import { cn } from '@/utils/cn'

export interface DropdownActionItem {
  id: string
  label: string
  shortcut?: string
  destructive?: boolean
  disabled?: boolean
  dividerBefore?: boolean
  active?: boolean
}

withDefaults(
  defineProps<{
    items: DropdownActionItem[]
    align?: 'start' | 'center' | 'end'
    side?: 'top' | 'right' | 'bottom' | 'left'
  }>(),
  {
    align: 'end',
    side: 'bottom',
  }
)

const emit = defineEmits<{
  select: [id: string]
}>()
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <slot />
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        :align="align"
        :side="side"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 min-w-[164px] rounded-[var(--app-popover-radius)] bg-popover text-popover-foreground border border-border/90 shadow-lg p-1.5 outline-none"
      >
        <template v-for="item in items" :key="item.id">
          <DropdownMenuSeparator
            v-if="item.dividerBefore"
            class="my-1 h-px bg-border"
          />
          <DropdownMenuItem
            :disabled="item.disabled"
            :class="
              cn(
                'flex items-center justify-between gap-2.5 px-2.5 py-2 text-[14px] leading-[20px] rounded-[var(--radius)] cursor-pointer select-none outline-none',
                'data-[highlighted]:bg-muted data-[disabled]:opacity-40 data-[disabled]:pointer-events-none',
                item.active && 'bg-accent text-accent-foreground font-medium',
                item.destructive && 'text-destructive data-[highlighted]:bg-destructive/10'
              )
            "
            @select="emit('select', item.id)"
          >
            <span>{{ item.label }}</span>
            <span v-if="item.shortcut" class="text-[12px] text-muted-foreground tabular-nums">
              {{ item.shortcut }}
            </span>
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
