<script setup lang="ts">
import { AlertCircle, Inbox } from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'

withDefaults(
  defineProps<{
    variant?: 'empty' | 'error'
    message: string
    actionLabel?: string
  }>(),
  {
    variant: 'empty',
    actionLabel: undefined,
  }
)

const emit = defineEmits<{
  action: []
}>()
</script>

<template>
  <div class="flex flex-col items-center justify-center py-6 px-3 text-center gap-2">
    <AlertCircle
      v-if="variant === 'error'"
      class="w-5 h-5 text-destructive"
      :stroke-width="1.75"
    />
    <Inbox
      v-else
      class="w-5 h-5 text-muted-foreground"
      :stroke-width="1.75"
    />
    <p
      class="text-[12px] leading-[18px] max-w-[300px]"
      :class="variant === 'error' ? 'text-destructive' : 'text-muted-foreground'"
    >
      {{ message }}
    </p>
    <QdButton
      v-if="actionLabel"
      :variant="variant === 'error' ? 'secondary' : 'primary'"
      size="sm"
      @click="emit('action')"
    >
      {{ actionLabel }}
    </QdButton>
  </div>
</template>
