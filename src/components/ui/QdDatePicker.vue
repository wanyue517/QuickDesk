<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from 'lucide-vue-next'
import QdPopover from './QdPopover.vue'
import QdButton from './QdButton.vue'
import {
  formatChineseDateHeading,
  getMonthGrid,
  parseLocalDate,
  todayLocalDate,
} from '@/utils/dateUtils'
import { cn } from '@/utils/cn'

const props = withDefaults(
  defineProps<{
    modelValue: string | null
    placeholder?: string
    clearable?: boolean
    minDate?: string
    class?: string
  }>(),
  {
    placeholder: '选择日期',
    clearable: false,
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: string | null]
}>()

const open = ref(false)
const today = computed(() => todayLocalDate())
const viewDate = ref(parseLocalDate(props.modelValue || today.value))

watch(open, (val) => {
  if (val) {
    viewDate.value = parseLocalDate(props.modelValue || today.value)
  }
})

const monthLabel = computed(
  () => `${viewDate.value.getFullYear()}年${viewDate.value.getMonth() + 1}月`
)

const cells = computed(() =>
  getMonthGrid(viewDate.value.getFullYear(), viewDate.value.getMonth())
)

function shiftMonth(delta: number) {
  viewDate.value = new Date(
    viewDate.value.getFullYear(),
    viewDate.value.getMonth() + delta,
    1
  )
}

function selectDate(localDate: string) {
  if (props.minDate && localDate < props.minDate) return
  emit('update:modelValue', localDate)
  open.value = false
}

function clear(e: MouseEvent) {
  e.stopPropagation()
  emit('update:modelValue', null)
}
</script>

<template>
  <QdPopover v-model:open="open" content-class="w-[248px] p-2.5">
    <template #trigger>
      <button
        type="button"
        :class="
          cn(
            'inline-flex items-center justify-between gap-2 h-8 px-2.5 text-[12px] rounded-[var(--radius)]',
            'bg-card border border-input/90 shadow-2xs hover:border-ring/60 transition-colors cursor-pointer tabular-nums',
            modelValue ? 'text-foreground' : 'text-muted-foreground',
            props.class
          )
        "
      >
        <span class="inline-flex items-center gap-1.5 truncate">
          <CalendarIcon class="w-3.5 h-3.5 text-muted-foreground shrink-0" :stroke-width="1.75" />
          <span>{{ modelValue ? formatChineseDateHeading(modelValue) : placeholder }}</span>
        </span>
        <X
          v-if="clearable && modelValue"
          class="w-3.5 h-3.5 text-muted-foreground hover:text-foreground shrink-0"
          @click="clear"
        />
      </button>
    </template>

    <div class="space-y-2">
      <div class="flex items-center justify-between">
        <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="上个月" @click="shiftMonth(-1)">
          <ChevronLeft class="w-3.5 h-3.5" />
        </QdButton>
        <span class="text-[12px] font-semibold tabular-nums">{{ monthLabel }}</span>
        <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="下个月" @click="shiftMonth(1)">
          <ChevronRight class="w-3.5 h-3.5" />
        </QdButton>
      </div>
      <div class="grid grid-cols-7 gap-0.5 text-center text-[11px] text-muted-foreground">
        <span v-for="w in ['一', '二', '三', '四', '五', '六', '日']" :key="w">{{ w }}</span>
      </div>
      <div class="grid grid-cols-7 gap-0.5">
        <button
          v-for="cell in cells"
          :key="cell.localDate"
          type="button"
          :disabled="Boolean(minDate && cell.localDate < minDate)"
          class="h-7 rounded-[var(--radius)] text-[11px] tabular-nums flex items-center justify-center transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
          :class="[
            cell.localDate === modelValue
              ? 'bg-primary text-primary-foreground font-semibold'
              : cell.inMonth
                ? 'text-foreground hover:bg-muted'
                : 'text-muted-foreground/45 hover:bg-muted/50',
            cell.localDate === today && cell.localDate !== modelValue
              ? 'border border-primary/70'
              : '',
          ]"
          @click="selectDate(cell.localDate)"
        >
          {{ cell.day }}
        </button>
      </div>
      <div class="flex items-center justify-between pt-1 border-t border-border/60">
        <button
          type="button"
          class="text-[11px] text-primary hover:underline cursor-pointer"
          @click="selectDate(today)"
        >
          今天
        </button>
        <button
          v-if="clearable && modelValue"
          type="button"
          class="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
          @click="emit('update:modelValue', null); open = false"
        >
          清除
        </button>
      </div>
    </div>
  </QdPopover>
</template>
