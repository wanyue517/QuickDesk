<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'

export interface FilterOption {
  id: string
  label: string
}

const props = defineProps<{
  modelValue: string
  options: FilterOption[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const currentLabel = computed(
  () => props.options.find((o) => o.id === props.modelValue)?.label || props.options[0]?.label || ''
)

const dropdownItems = computed<DropdownActionItem[]>(() =>
  props.options.map((o) => ({
    id: o.id,
    label: o.label,
    active: o.id === props.modelValue,
  }))
)
</script>

<template>
  <QdDropdown :items="dropdownItems" align="end" @select="emit('update:modelValue', $event)">
    <button
      type="button"
      class="inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius)] text-[12px] leading-[17px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span>{{ currentLabel }}</span>
      <ChevronDown class="w-3.5 h-3.5" :stroke-width="1.75" />
    </button>
  </QdDropdown>
</template>
