<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  CalendarPlus,
  Plus,
  CheckCircle2,
  Circle,
  ListTodo,
} from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdPopover from '@/components/ui/QdPopover.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import {
  addDaysLocal,
  formatChineseDateHeading,
  getMonthGrid,
  parseLocalDate,
  todayLocalDate,
} from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()

const calendarPopoverOpen = ref(false)
const today = computed(() => todayLocalDate())
const selectedDate = computed(() => appStore.activeCalendarDate)

const viewMonthDate = ref(parseLocalDate(selectedDate.value))
const monthYearLabel = computed(
  () => `${viewMonthDate.value.getFullYear()}年${viewMonthDate.value.getMonth() + 1}月`
)

const monthCells = computed(() =>
  getMonthGrid(viewMonthDate.value.getFullYear(), viewMonthDate.value.getMonth())
)

const datesWithEntries = computed(() => {
  const set = new Set<string>()
  for (const e of dataStore.activeCalendarEntries) {
    set.add(e.localDate)
  }
  return set
})

const entriesForDay = computed(() => dataStore.getCalendarEntriesByDate(selectedDate.value))

// Due tasks on selected date (shown in a separate section, never confused with diary entries)
const dueTasksForDay = computed(() =>
  dataStore.activeTasks.filter(
    (t) => t.status === 'pending' && t.dueDate === selectedDate.value
  )
)

function shiftDay(delta: number) {
  appStore.activeCalendarDate = addDaysLocal(selectedDate.value, delta)
  viewMonthDate.value = parseLocalDate(appStore.activeCalendarDate)
}

function goToday() {
  appStore.activeCalendarDate = today.value
  viewMonthDate.value = parseLocalDate(today.value)
}

function shiftMonth(delta: number) {
  viewMonthDate.value = new Date(
    viewMonthDate.value.getFullYear(),
    viewMonthDate.value.getMonth() + delta,
    1
  )
}

function pickDate(localDate: string) {
  appStore.activeCalendarDate = localDate
  viewMonthDate.value = parseLocalDate(localDate)
  calendarPopoverOpen.value = false
}

function createEntryForDay() {
  // PRD F06: blank calendar entry is explicitly allowed
  const entry = dataStore.createCalendarEntry({ localDate: selectedDate.value })
  appStore.openCalendarEntryEditor(entry.id, entry.localDate)
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader title="日历记事">
      <template #actions>
        <QdButton variant="secondary" size="sm" @click="appStore.openCalendarBatch()">
          <CalendarPlus class="w-3.5 h-3.5" :stroke-width="1.75" />
          <span>批量生成</span>
        </QdButton>
        <QdButton variant="primary" size="sm" @click="createEntryForDay">
          <Plus class="w-3.5 h-3.5" :stroke-width="1.75" />
          <span>新建</span>
        </QdButton>
      </template>
    </PageHeader>

    <!-- Compact Date Switcher + On-demand Month Popover (U10) -->
    <div class="shrink-0 mb-2 flex items-center justify-between gap-2 pb-1.5 border-b border-border/70">
      <div class="flex items-center gap-1">
        <QdButton variant="ghost" size="icon" class="h-7 w-7" title="前一天" aria-label="前一天" @click="shiftDay(-1)">
          <ChevronLeft class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>

        <QdPopover v-model:open="calendarPopoverOpen" content-class="w-[248px] p-2.5">
          <template #trigger>
            <button
              type="button"
              class="h-7 px-2 rounded-[var(--radius)] text-[13px] font-medium text-foreground hover:bg-muted transition-colors cursor-pointer tabular-nums"
              title="点击展开月历"
            >
              {{ formatChineseDateHeading(selectedDate) }}
            </button>
          </template>

          <!-- Month Grid inside Popover -->
          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="上个月" @click="shiftMonth(-1)">
                <ChevronLeft class="w-3.5 h-3.5" />
              </QdButton>
              <span class="text-[12px] font-semibold tabular-nums">{{ monthYearLabel }}</span>
              <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="下个月" @click="shiftMonth(1)">
                <ChevronRight class="w-3.5 h-3.5" />
              </QdButton>
            </div>
            <div class="grid grid-cols-7 gap-0.5 text-center text-[11px] text-muted-foreground">
              <span v-for="w in ['一', '二', '三', '四', '五', '六', '日']" :key="w">{{ w }}</span>
            </div>
            <div class="grid grid-cols-7 gap-0.5">
              <button
                v-for="cell in monthCells"
                :key="cell.localDate"
                type="button"
                :aria-label="`${cell.localDate}${datesWithEntries.has(cell.localDate) ? '，有记事' : ''}`"
                class="relative h-7 rounded-[var(--radius)] text-[11px] tabular-nums flex items-center justify-center cursor-pointer transition-colors"
                :class="[
                  cell.localDate === selectedDate
                    ? 'bg-primary text-primary-foreground font-semibold'
                    : cell.inMonth
                      ? 'text-foreground hover:bg-muted'
                      : 'text-muted-foreground/50 hover:bg-muted/50',
                  cell.localDate === today && cell.localDate !== selectedDate
                    ? 'border border-primary'
                    : '',
                ]"
                @click="pickDate(cell.localDate)"
              >
                <span>{{ cell.day }}</span>
                <span
                  v-if="datesWithEntries.has(cell.localDate)"
                  class="absolute bottom-0.5 w-1 h-1 rounded-full"
                  :class="cell.localDate === selectedDate ? 'bg-primary-foreground' : 'bg-primary'"
                />
              </button>
            </div>
          </div>
        </QdPopover>

        <QdButton variant="ghost" size="icon" class="h-7 w-7" title="后一天" aria-label="后一天" @click="shiftDay(1)">
          <ChevronRight class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </div>

      <button
        v-if="selectedDate !== today"
        type="button"
        class="text-[12px] text-primary font-medium hover:underline cursor-pointer"
        @click="goToday"
      >
        回到今天
      </button>
      <span v-else class="text-[11px] text-muted-foreground">今天</span>
    </div>

    <!-- Entries list for selected date -->
    <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1 space-y-2.5">
      <EmptyErrorState
        v-if="entriesForDay.length === 0 && dueTasksForDay.length === 0"
        message="这一天还没有记事，可新建空白记录或按日期范围批量生成"
        action-label="新建当日记事"
        @action="createEntryForDay"
      />

      <div v-if="entriesForDay.length > 0" class="divide-y divide-border/50">
        <div
          v-for="entry in entriesForDay"
          :key="entry.id"
          role="button"
          tabindex="0"
          class="h-[var(--app-row-height)] px-2 flex items-center gap-2 rounded-[var(--radius)] hover:bg-muted/70 transition-colors cursor-pointer"
          @click="appStore.openCalendarEntryEditor(entry.id, entry.localDate)"
          @keydown.enter="appStore.openCalendarEntryEditor(entry.id, entry.localDate)"
        >
          <CheckCircle2
            v-if="entry.filledStatus === 'filled'"
            class="w-3.5 h-3.5 text-success shrink-0"
            :stroke-width="1.75"
          />
          <Circle v-else class="w-3.5 h-3.5 text-muted-foreground shrink-0" :stroke-width="1.75" />
          <span class="flex-1 min-w-0 truncate text-[13px] text-foreground">
            {{ entry.title || '每日记事（未填标题）' }}
          </span>
          <span
            class="text-[11px] shrink-0"
            :class="entry.filledStatus === 'filled' ? 'text-success' : 'text-muted-foreground'"
          >
            {{ entry.filledStatus === 'filled' ? '已填写' : '待填写' }}
          </span>
        </div>
      </div>

      <!-- Separate section for due tasks (never mixed as diary entries) -->
      <div v-if="dueTasksForDay.length > 0" class="pt-1 border-t border-border/60">
        <div class="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
          当日截止待办 ({{ dueTasksForDay.length }})
        </div>
        <div class="divide-y divide-border/40">
          <div
            v-for="task in dueTasksForDay"
            :key="task.id"
            role="button"
            tabindex="0"
            class="h-8 px-2 flex items-center gap-2 rounded-[var(--radius)] hover:bg-muted/60 cursor-pointer"
            @click="appStore.openTaskDetail(task.id, task.groupId)"
          >
            <ListTodo class="w-3.5 h-3.5 text-primary shrink-0" :stroke-width="1.75" />
            <span class="flex-1 min-w-0 truncate text-[12px] text-foreground">{{ task.title }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
