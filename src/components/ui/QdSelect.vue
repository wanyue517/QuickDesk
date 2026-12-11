<script setup lang="ts">
import { computed } from 'vue'
import {
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPortal,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from 'reka-ui'
import { Check, ChevronDown } from 'lucide-vue-next'
import { cn } from '@/utils/cn'

export interface SelectOption {
  value: string
  label: string
}

const props = withDefaults(
  defineProps<{
    modelValue: string
    options: SelectOption[]
    placeholder?: string
    ariaLabel?: string
    class?: string
  }>(),
  {
    placeholder: '请选择',
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const currentLabel = computed(
  () => props.options.find((o) => o.value === props.modelValue)?.label ?? props.placeholder
)
</script>

<template>
  <SelectRoot :model-value="modelValue" @update:model-value="emit('update:modelValue', String($event))">
    <SelectTrigger
      :aria-label="ariaLabel"
      :class="
        cn(
          'inline-flex min-w-0 max-w-full items-center justify-between gap-2 h-9 px-3 text-[14px] whitespace-nowrap overflow-hidden rounded-[var(--radius)]',
          'bg-card text-foreground border border-input/90 shadow-2xs hover:border-ring/60 transition-colors cursor-pointer',
          'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-0',
          props.class
        )
      "
    >
      <SelectValue :placeholder="placeholder" class="min-w-0 flex-1 truncate text-left" :title="currentLabel">{{ currentLabel }}</SelectValue>
      <ChevronDown class="w-4 h-4 text-muted-foreground shrink-0" :stroke-width="1.75" />
    </SelectTrigger>

    <SelectPortal>
      <SelectContent
        position="popper"
        :side-offset="4"
        class="z-50 min-w-[var(--reka-select-trigger-width)] max-h-60 max-w-[calc(100vw-24px)] overflow-hidden rounded-[var(--app-popover-radius)] bg-popover text-popover-foreground border border-border shadow-lg p-1.5"
      >
        <SelectViewport>
          <SelectItem
            v-for="opt in options"
            :key="opt.value"
            :value="opt.value"
            class="flex min-w-0 items-center justify-between gap-2 px-2.5 py-2 whitespace-nowrap text-[14px] rounded-[var(--radius)] cursor-pointer select-none outline-none data-[highlighted]:bg-muted data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground data-[state=checked]:font-medium"
          >
            <SelectItemText class="min-w-0 flex-1 truncate" :title="opt.label">{{ opt.label }}</SelectItemText>
            <SelectItemIndicator class="shrink-0">
              <Check class="w-3.5 h-3.5 text-primary" :stroke-width="2" />
            </SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
