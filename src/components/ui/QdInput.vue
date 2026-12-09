<script setup lang="ts">
import { ref } from 'vue'
import { cn } from '@/utils/cn'

const props = withDefaults(
  defineProps<{
    modelValue?: string
    type?: string
    placeholder?: string
    disabled?: boolean
    error?: string | null
    ariaLabel?: string
    id?: string
    class?: string
  }>(),
  {
    modelValue: '',
    type: 'text',
    disabled: false,
    error: null,
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  keydown: [e: KeyboardEvent]
  focus: [e: FocusEvent]
  blur: [e: FocusEvent]
}>()

const inputRef = ref<HTMLInputElement | null>(null)

function focus() {
  inputRef.value?.focus()
}

defineExpose({ focus, inputRef })
</script>

<template>
  <div class="w-full">
    <input
      :id="id"
      ref="inputRef"
      :type="type"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :aria-label="ariaLabel"
      :aria-invalid="Boolean(error)"
      :class="
        cn(
          'w-full h-8 px-2.5 text-[13px] leading-[19px] rounded-[var(--radius)]',
          'bg-card text-foreground placeholder:text-muted-foreground shadow-2xs',
          'border transition-all duration-120',
          error ? 'border-destructive' : 'border-input/90 hover:border-ring/60 focus:border-ring',
          'focus-visible:outline-2 focus-visible:outline-ring/25 focus-visible:outline-offset-0',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          props.class
        )
      "
      @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
      @keydown="emit('keydown', $event)"
      @focus="emit('focus', $event)"
      @blur="emit('blur', $event)"
    />
    <p v-if="error" class="mt-1 text-[11px] leading-[16px] text-destructive">
      {{ error }}
    </p>
  </div>
</template>
