<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Plus,
  CheckCircle2,
  Circle,
  Trash2,
  X,
  CalendarPlus,
} from 'lucide-vue-next'
import MasterDetailShell from '@/components/common/MasterDetailShell.vue'
import PageHeader from '@/components/common/PageHeader.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import CalendarEntryEditorView from '@/views/CalendarEntryEditorView.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdDatePicker from '@/components/ui/QdDatePicker.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import {
  enumerateBatchDates,
  formatChineseDateHeading,
  formatShortMonthDay,
  getFullWeekDates,
  getMonthDates,
  todayLocalDate,
} from '@/utils/dateUtils'
import { createUuid, cn } from '@/utils/cn'

type RangePresetMode = 'week' | 'month' | 'custom'

const appStore = useAppStore()
const dataStore = useDataStore()

const showPlanner = ref(false)
const plannerMode = ref<RangePresetMode>('week')
const selectedDates = ref<string[]>(getFullWeekDates(0))
const customStart = ref<string | null>(todayLocalDate())
const customEnd = ref<string | null>(todayLocalDate())
const extraDateToAdd = ref<string | null>(null)
const quickAddDate = ref<string | null>(null)
const titleTemplate = ref('')

const hasDetail = computed(() => Boolean(appStore.activeCalendarEntryId))

// Sorted top-to-bottom list of every calendar entry
const allEntries = computed(() =>
  [...dataStore.activeCalendarEntries].sort((a, b) => {
    if (a.localDate !== b.localDate) return a.localDate.localeCompare(b.localDate)
    return a.createdAt.localeCompare(b.createdAt)
  })
)

function selectPlannerPreset(mode: RangePresetMode) {
  plannerMode.value = mode
  if (mode === 'week') {
    selectedDates.value = getFullWeekDates(0)
  } else if (mode === 'month') {
    selectedDates.value = getMonthDates(0)
  } else {
    applyCustomRange()
  }
}

function applyCustomRange() {
  if (!customStart.value || !customEnd.value) return
  const res = enumerateBatchDates(customStart.value, customEnd.value, [1, 2, 3, 4, 5, 6, 7])
  if (!res.error) {
    selectedDates.value = res.dates
  }
}

function removeDateFromPlan(d: string) {
  selectedDates.value = selectedDates.value.filter((item) => item !== d)
}

function addDateToPlan(d: string | null) {
  if (!d) return
  if (!selectedDates.value.includes(d)) {
    selectedDates.value = [...selectedDates.value, d].sort()
  }
  extraDateToAdd.value = null
}

function generateFromPlan() {
  if (selectedDates.value.length === 0) return
  const res = dataStore.createCalendarEntriesFromDates({
    dates: selectedDates.value,
    titleTemplate: titleTemplate.value,
    markdownTemplate: '',
    skipExistingSameTemplate: true,
    requestId: createUuid(),
  })
  showPlanner.value = false
  if (res.created.length > 0) {
    appStore.openCalendarEntryEditor(res.created[0].id, res.created[0].localDate)
    appStore.registerUndo(
      `创建 ${res.created.length} 条记事`,
      () => dataStore.undoCalendarBatch(res.batch.id),
      `已生成 ${res.created.length} 天记事`
    )
  } else {
    appStore.showToast('所选日期已有记录')
  }
}

function addSingleDateEntry(d: string | null) {
  if (!d) return
  const entry = dataStore.createCalendarEntry({ localDate: d })
  quickAddDate.value = null
  appStore.openCalendarEntryEditor(entry.id, entry.localDate)
}

function removeEntry(id: string) {
  dataStore.softDeleteCalendarEntry(id)
  if (appStore.activeCalendarEntryId === id) {
    appStore.activeCalendarEntryId = null
  }
  appStore.showToast('已移至回收站')
}
</script>

<template>
  <MasterDetailShell :has-detail="hasDetail">
    <template #list="{ isSidebar }">
      <PageHeader title="日历记事" :subtitle="`${allEntries.length}`">
        <template #actions>
          <QdButton
            variant="secondary"
            size="sm"
            @click="showPlanner = !showPlanner"
          >
            <CalendarPlus class="w-3.5 h-3.5" :stroke-width="1.75" />
            <span v-if="!isSidebar">周记 / 月记</span>
          </QdButton>
          <QdDatePicker
            v-if="!isSidebar"
            v-model="quickAddDate"
            placeholder="添加日期"
            class="h-7 px-2 text-[12px]"
            @update:model-value="addSingleDateEntry"
          />
        </template>
      </PageHeader>

      <!-- Convenient Week / Month / Custom Range Selector -->
      <div
        v-if="showPlanner && !isSidebar"
        class="shrink-0 mb-2.5 p-2.5 bg-card border border-border rounded-[var(--radius)] space-y-2 shadow-2xs"
      >
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1">
            <QdButton
              :variant="plannerMode === 'week' ? 'primary' : 'secondary'"
              size="sm"
              @click="selectPlannerPreset('week')"
            >
              本周（周记）
            </QdButton>
            <QdButton
              :variant="plannerMode === 'month' ? 'primary' : 'secondary'"
              size="sm"
              @click="selectPlannerPreset('month')"
            >
              本月（月记）
            </QdButton>
            <QdButton
              :variant="plannerMode === 'custom' ? 'primary' : 'secondary'"
              size="sm"
              @click="selectPlannerPreset('custom')"
            >
              自定义区间
            </QdButton>
          </div>
          <button
            type="button"
            class="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            @click="showPlanner = false"
          >
            收起
          </button>
        </div>

        <div v-if="plannerMode === 'custom'" class="flex items-center gap-2 flex-wrap">
          <QdDatePicker v-model="customStart" placeholder="开始日期" class="h-7" @update:model-value="applyCustomRange" />
          <span class="text-[12px] text-muted-foreground">至</span>
          <QdDatePicker v-model="customEnd" placeholder="结束日期" class="h-7" @update:model-value="applyCustomRange" />
        </div>

        <div class="flex items-center gap-2">
          <QdInput
            v-model="titleTemplate"
            placeholder="统一标题（可选）"
            class="h-7 text-[12px]"
          />
          <QdDatePicker
            v-model="extraDateToAdd"
            placeholder="+ 增加日期"
            class="h-7 shrink-0"
            @update:model-value="addDateToPlan"
          />
        </div>

        <!-- Editable date chips (freely delete or add any date) -->
        <div class="max-h-24 overflow-y-auto flex flex-wrap gap-1 pt-0.5">
          <span
            v-for="d in selectedDates"
            :key="d"
            class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted text-[11px] text-foreground tabular-nums"
          >
            <span>{{ formatShortMonthDay(d) }}</span>
            <button
              type="button"
              aria-label="移除日期"
              class="text-muted-foreground hover:text-destructive cursor-pointer"
              @click="removeDateFromPlan(d)"
            >
              <X class="w-3 h-3" />
            </button>
          </span>
          <span v-if="selectedDates.length === 0" class="text-[11px] text-muted-foreground">
            请至少保留一天
          </span>
        </div>

        <div class="flex items-center justify-between pt-1 border-t border-border/60">
          <span class="text-[11px] text-muted-foreground tabular-nums">
            共 {{ selectedDates.length }} 天
          </span>
          <QdButton
            variant="primary"
            size="sm"
            :disabled="selectedDates.length === 0"
            @click="generateFromPlan"
          >
            生成 {{ selectedDates.length }} 天列表
          </QdButton>
        </div>
      </div>

      <!-- Top-to-bottom Daily Entries List -->
      <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">
        <EmptyErrorState
          v-if="allEntries.length === 0 && !showPlanner"
          message="暂无日历记事，可快速生成周记、月记或添加单日"
          action-label="创建周记 / 月记"
          @action="showPlanner = true"
        />

        <div v-else class="space-y-0.5">
          <div
            v-for="entry in allEntries"
            :key="entry.id"
            role="button"
            tabindex="0"
            :class="
              cn(
                'group h-[var(--app-row-height)] px-2 flex items-center gap-2 rounded-[var(--radius)] transition-colors cursor-pointer',
                appStore.activeCalendarEntryId === entry.id
                  ? 'bg-accent text-accent-foreground'
                  : 'hover:bg-muted/70'
              )
            "
            @click="appStore.openCalendarEntryEditor(entry.id, entry.localDate)"
            @keydown.enter="appStore.openCalendarEntryEditor(entry.id, entry.localDate)"
          >
            <CheckCircle2
              v-if="entry.filledStatus === 'filled'"
              class="w-3.5 h-3.5 text-success shrink-0"
              :stroke-width="1.75"
            />
            <Circle v-else class="w-3.5 h-3.5 text-muted-foreground shrink-0" :stroke-width="1.75" />

            <span class="text-[12px] font-medium tabular-nums shrink-0">
              {{ formatChineseDateHeading(entry.localDate) }}
            </span>

            <span class="flex-1 min-w-0 truncate text-[12px] text-muted-foreground">
              {{ entry.title || '每日记事' }}
            </span>

            <button
              type="button"
              aria-label="删除"
              title="删除"
              class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-6 h-6 rounded flex items-center justify-center hover:bg-secondary text-destructive cursor-pointer shrink-0"
              @click.stop="removeEntry(entry.id)"
            >
              <Trash2 class="w-3.5 h-3.5" :stroke-width="1.75" />
            </button>
          </div>
        </div>
      </div>
    </template>

    <template #detail="{ collapsed, toggleSidebar }">
      <CalendarEntryEditorView
        embedded
        :sidebar-collapsed="collapsed"
        @toggle-sidebar="toggleSidebar"
      />
    </template>
  </MasterDetailShell>
</template>
