<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import { cn } from '@/utils/cn'

const props = withDefaults(
  defineProps<{
    modelValue?: boolean
    disabled?: boolean
    ariaLabel?: string
  }>(),
  {
    modelValue: false,
    disabled: false,
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()
</script>

<template>
  <SwitchRoot
    :model-value="modelValue"
    :disabled="disabled"
    :aria-label="ariaLabel"
    :class="
      cn(
        'inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors duration-120',
        'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        modelValue ? 'bg-primary' : 'bg-input'
      )
    "
    @update:model-value="emit('update:modelValue', Boolean($event))"
  >
    <SwitchThumb
      :class="
        cn(
          'pointer-events-none block h-3.5 w-3.5 rounded-full bg-card shadow-xs transition-transform duration-120',
          modelValue ? 'translate-x-4' : 'translate-x-0.5'
        )
      "
    />
  </SwitchRoot>
</template>
