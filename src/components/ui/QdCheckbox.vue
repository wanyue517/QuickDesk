<script setup lang="ts">
import { CheckboxIndicator, CheckboxRoot } from 'reka-ui'
import { Check } from 'lucide-vue-next'
import { cn } from '@/utils/cn'

const props = withDefaults(
  defineProps<{
    modelValue?: boolean
    disabled?: boolean
    ariaLabel?: string
    class?: string
  }>(),
  {
    modelValue: false,
    disabled: false,
  }
)

const emit = defineEmits<{
  'update:modelValue': [checked: boolean]
}>()
</script>

<template>
  <button
    type="button"
    class="inline-flex items-center justify-center w-7 h-7 -m-1.5 rounded-[var(--radius)] hover:bg-muted/70 transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-ring"
    :disabled="disabled"
    :aria-label="ariaLabel"
    @click.stop="emit('update:modelValue', !modelValue)"
  >
    <CheckboxRoot
      :model-value="modelValue"
      :disabled="disabled"
      tabindex="-1"
      :class="
        cn(
          'w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors pointer-events-none',
          modelValue
            ? 'bg-primary border-primary text-primary-foreground'
            : 'bg-card border-input',
          props.class
        )
      "
    >
      <CheckboxIndicator class="flex items-center justify-center">
        <Check class="w-3 h-3" :stroke-width="2.5" />
      </CheckboxIndicator>
    </CheckboxRoot>
  </button>
</template>
