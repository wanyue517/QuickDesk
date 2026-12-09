<script setup lang="ts">
import { computed, ref } from 'vue'
import PageHeader from '@/components/common/PageHeader.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import {
  enumerateBatchDates,
  formatChineseDateHeading,
  formatShortMonthDay,
  getWorkweekRange,
} from '@/utils/dateUtils'
import { createUuid } from '@/utils/cn'

const appStore = useAppStore()
const dataStore = useDataStore()

const defaultRange = getWorkweekRange(0)
const startDate = ref(defaultRange.startDate)
const endDate = ref(defaultRange.endDate)
const weekdays = ref<number[]>([1, 2, 3, 4, 5]) // Mon-Fri
const titleTemplate = ref('')
const markdownTemplate = ref('')
const skipExisting = ref(true)
const requestId = ref(createUuid())
const submitError = ref<string | null>(null)

const weekdayDefs = [
  { id: 1, label: '一' },
  { id: 2, label: '二' },
  { id: 3, label: '三' },
  { id: 4, label: '四' },
  { id: 5, label: '五' },
  { id: 6, label: '六' },
  { id: 7, label: '日' },
]

function applyPreset(preset: 'this_workweek' | 'next_workweek' | 'all_days') {
  if (preset === 'this_workweek') {
    const r = getWorkweekRange(0)
    startDate.value = r.startDate
    endDate.value = r.endDate
    weekdays.value = [1, 2, 3, 4, 5]
  } else if (preset === 'next_workweek') {
    const r = getWorkweekRange(1)
    startDate.value = r.startDate
    endDate.value = r.endDate
    weekdays.value = [1, 2, 3, 4, 5]
  } else {
    weekdays.value = [1, 2, 3, 4, 5, 6, 7]
  }
  requestId.value = createUuid()
}

function toggleWeekday(id: number) {
  if (weekdays.value.includes(id)) {
    weekdays.value = weekdays.value.filter((d) => d !== id)
  } else {
    weekdays.value = [...weekdays.value, id].sort((a, b) => a - b)
  }
  requestId.value = createUuid()
}

const preview = computed(() =>
  enumerateBatchDates(startDate.value, endDate.value, weekdays.value)
)

const rangeSummary = computed(() => {
  if (preview.value.dates.length === 0) return '将生成 0 条'
  const first = formatShortMonthDay(preview.value.dates[0])
  const last = formatShortMonthDay(preview.value.dates[preview.value.dates.length - 1])
  return `将生成 ${preview.value.dates.length} 条 · ${first}—${last}`
})

function handleCreate() {
  submitError.value = null
  if (preview.value.error || preview.value.dates.length === 0) return

  try {
    const res = dataStore.createCalendarBatch({
      startDate: startDate.value,
      endDate: endDate.value,
      weekdays: weekdays.value,
      titleTemplate: titleTemplate.value,
      markdownTemplate: markdownTemplate.value,
      skipExistingSameTemplate: skipExisting.value,
      requestId: requestId.value,
    })

    const createdCount = res.created.length
    const skipNote = res.skippedDates.length > 0 ? `（跳过 ${res.skippedDates.length} 天已有记录）` : ''
    appStore.registerUndo(
      `批量创建 ${createdCount} 条日历记事`,
      () => dataStore.undoCalendarBatch(res.batch.id),
      `已创建 ${createdCount} 条记事${skipNote}`
    )

    if (res.created.length > 0) {
      appStore.activeCalendarDate = res.created[0].localDate
    }
    appStore.navigateTab('calendar')
  } catch (err) {
    submitError.value = err instanceof Error ? err.message : '批量生成失败，已回滚'
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      title="批量创建日历记事"
      show-back
      back-label="返回日历"
      @back="appStore.navigateTab('calendar')"
    />

    <div class="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-0.5">
      <!-- Quick Presets -->
      <div class="flex items-center gap-1.5 flex-wrap">
        <QdButton variant="secondary" size="sm" @click="applyPreset('this_workweek')">本周工作日</QdButton>
        <QdButton variant="secondary" size="sm" @click="applyPreset('next_workweek')">下周工作日</QdButton>
        <QdButton variant="secondary" size="sm" @click="applyPreset('all_days')">全部日期</QdButton>
      </div>

      <!-- Start / End Local Dates -->
      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="block text-[11px] text-muted-foreground mb-1">开始日期</label>
          <input
            v-model="startDate"
            type="date"
            class="w-full h-8 px-2 text-[12px] bg-card border border-input rounded-[var(--radius)] text-foreground tabular-nums"
            @change="requestId = createUuid()"
          />
        </div>
        <div>
          <label class="block text-[11px] text-muted-foreground mb-1">结束日期</label>
          <input
            v-model="endDate"
            type="date"
            class="w-full h-8 px-2 text-[12px] bg-card border border-input rounded-[var(--radius)] text-foreground tabular-nums"
            @change="requestId = createUuid()"
          />
        </div>
      </div>

      <!-- Weekday Buttons Mon..Sun -->
      <div>
        <label class="block text-[11px] text-muted-foreground mb-1">包含星期</label>
        <div class="flex items-center gap-1">
          <button
            v-for="wd in weekdayDefs"
            :key="wd.id"
            type="button"
            class="w-8 h-7 rounded-[var(--radius)] text-[12px] font-medium border transition-colors cursor-pointer"
            :class="
              weekdays.includes(wd.id)
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-card text-foreground border-input hover:bg-muted'
            "
            @click="toggleWeekday(wd.id)"
          >
            {{ wd.label }}
          </button>
        </div>
      </div>

      <!-- Optional Title & Markdown Template -->
      <div class="space-y-1.5">
        <QdInput
          v-model="titleTemplate"
          placeholder="共同标题模板（可选，留空生成空白记事）"
          aria-label="共同标题模板"
        />
        <textarea
          v-model="markdownTemplate"
          rows="2"
          placeholder="共同 Markdown 内容模板（可选）…"
          class="w-full p-2 text-[12px] bg-card border border-input focus:border-ring rounded-[var(--radius)] text-foreground placeholder:text-muted-foreground outline-none resize-none"
        />
        <label class="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
          <input v-model="skipExisting" type="checkbox" class="accent-[var(--primary)]" />
          <span>跳过已有同模板记录（绝不覆盖已填写内容）</span>
        </label>
      </div>

      <p v-if="preview.error || submitError" class="text-[11px] text-destructive">
        {{ submitError || preview.error }}
      </p>

      <!-- Hit Dates Preview -->
      <div v-if="preview.dates.length > 0" class="border border-border rounded-[var(--radius)] bg-card p-2">
        <div class="text-[11px] text-muted-foreground mb-1 tabular-nums">
          命中日期预览（{{ preview.dates.length }} 天，生成独立日记，非重复提醒）
        </div>
        <div class="max-h-24 overflow-y-auto flex flex-wrap gap-1">
          <span
            v-for="d in preview.dates.slice(0, 40)"
            :key="d"
            class="px-1.5 py-0.5 text-[11px] rounded bg-muted text-foreground tabular-nums"
          >
            {{ formatChineseDateHeading(d) }}
          </span>
          <span v-if="preview.dates.length > 40" class="text-[11px] text-muted-foreground px-1">
            …等共 {{ preview.dates.length }} 天
          </span>
        </div>
      </div>
    </div>

    <!-- Fixed Bottom Submit Bar -->
    <div class="shrink-0 pt-2 mt-2 border-t border-border flex items-center justify-between gap-2">
      <span class="text-[12px] text-muted-foreground tabular-nums truncate">
        {{ rangeSummary }}
      </span>
      <QdButton
        variant="primary"
        size="sm"
        :disabled="Boolean(preview.error) || preview.dates.length === 0"
        @click="handleCreate"
      >
        创建 {{ preview.dates.length }} 条记事
      </QdButton>
    </div>
  </div>
</template>
