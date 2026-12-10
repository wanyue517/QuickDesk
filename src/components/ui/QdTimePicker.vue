<script setup lang="ts">
import { computed, ref } from 'vue'
import { Clock } from 'lucide-vue-next'
import QdPopover from './QdPopover.vue'
import { cn } from '@/utils/cn'

const props = withDefaults(
  defineProps<{
    modelValue: string // "HH:mm"
    class?: string
  }>(),
  {
    modelValue: '09:00',
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const open = ref(false)

const currentHour = computed(() => props.modelValue.split(':')[0] || '09')
const currentMinute = computed(() => props.modelValue.split(':')[1] || '00')

const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
const minutes = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55']

function pickHour(h: string) {
  emit('update:modelValue', `${h}:${currentMinute.value}`)
}

function pickMinute(m: string) {
  emit('update:modelValue', `${currentHour.value}:${m}`)
  open.value = false
}
</script>

<template>
  <QdPopover v-model:open="open" content-class="w-[228px] p-2">
    <template #trigger>
      <button
        type="button"
        :class="
          cn(
            'inline-flex items-center gap-1.5 h-8 px-2.5 text-[12px] rounded-[var(--radius)]',
            'bg-card text-foreground border border-input/90 shadow-2xs hover:border-ring/60 transition-colors cursor-pointer tabular-nums',
            props.class
          )
        "
      >
        <Clock class="w-3.5 h-3.5 text-muted-foreground shrink-0" :stroke-width="1.75" />
        <span>{{ modelValue || '09:00' }}</span>
      </button>
    </template>

    <div class="grid grid-cols-2 gap-2">
      <div>
        <div class="text-[11px] text-muted-foreground px-1 pb-1">时</div>
        <div class="h-44 overflow-y-auto space-y-0.5 pr-1">
          <button
            v-for="h in hours"
            :key="h"
            type="button"
            class="w-full h-6 px-2 rounded-[var(--radius)] text-[12px] text-left tabular-nums cursor-pointer transition-colors"
            :class="h === currentHour ? 'bg-primary text-primary-foreground font-medium' : 'hover:bg-muted text-foreground'"
            @click="pickHour(h)"
          >
            {{ h }}:00
          </button>
        </div>
      </div>
      <div>
        <div class="text-[11px] text-muted-foreground px-1 pb-1">分</div>
        <div class="h-44 overflow-y-auto space-y-0.5 pr-1">
          <button
            v-for="m in minutes"
            :key="m"
            type="button"
            class="w-full h-6 px-2 rounded-[var(--radius)] text-[12px] text-left tabular-nums cursor-pointer transition-colors"
            :class="m === currentMinute ? 'bg-accent text-accent-foreground font-medium' : 'hover:bg-muted text-foreground'"
            @click="pickMinute(m)"
          >
            {{ currentHour }}:{{ m }}
          </button>
        </div>
      </div>
    </div>
  </QdPopover>
</template>
