<script setup lang="ts">
import { ChevronLeft } from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'

withDefaults(
  defineProps<{
    title: string
    subtitle?: string
    showBack?: boolean
    backLabel?: string
  }>(),
  {
    subtitle: undefined,
    showBack: false,
    backLabel: '返回',
  }
)

const emit = defineEmits<{
  back: []
}>()
</script>

<template>
  <div class="h-7 shrink-0 flex items-center justify-between gap-2 mb-1.5">
    <div class="flex items-center gap-1.5 min-w-0">
      <slot name="leading" />
      <QdButton
        v-if="showBack"
        variant="ghost"
        size="icon"
        :title="backLabel"
        :aria-label="backLabel"
        class="-ml-1.5"
        @click="emit('back')"
      >
        <ChevronLeft class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
      </QdButton>
      <h1 class="text-[15px] leading-[22px] font-semibold text-foreground truncate">
        {{ title }}
      </h1>
      <span v-if="subtitle" class="text-[12px] leading-[17px] text-muted-foreground truncate tabular-nums">
        {{ subtitle }}
      </span>
    </div>
    <div class="flex items-center gap-1 shrink-0">
      <slot name="actions" />
    </div>
  </div>
</template>
