<script setup lang="ts">
import { computed, ref } from 'vue'
import { CalendarDays, CalendarPlus, Trash2, X } from 'lucide-vue-next'
import MasterDetailShell from '@/components/common/MasterDetailShell.vue'
import PageHeader from '@/components/common/PageHeader.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import CalendarJournalEditorView from '@/views/CalendarJournalEditorView.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdDatePicker from '@/components/ui/QdDatePicker.vue'
import QdContextMenu, { type ContextActionItem } from '@/components/ui/QdContextMenu.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import type { CalendarJournal } from '@/types/models'
import {
  enumerateBatchDates,
  formatRelativeTime,
  formatShortMonthDay,
  getFullWeekDates,
  getMonthDates,
  todayLocalDate,
} from '@/utils/dateUtils'
import { cn } from '@/utils/cn'
import { formatJournalClipboard } from '@/utils/journalClipboard'
import { nativeBridge } from '@/services/bridge'

type RangePresetMode = 'week' | 'month' | 'custom'

const appStore = useAppStore()
const dataStore = useDataStore()

const showPlanner = ref(false)
const plannerMode = ref<RangePresetMode>('week')
const selectedDates = ref<string[]>(getFullWeekDates(0))
const customStart = ref<string | null>(todayLocalDate())
const customEnd = ref<string | null>(todayLocalDate())
const extraDateToAdd = ref<string | null>(null)
const titleInput = ref('')

const hasDetail = computed(() => Boolean(appStore.activeJournalId))

const journals = computed(() => dataStore.activeCalendarJournals)

function defaultTitleFor(mode: RangePresetMode, dates: string[]): string {
  if (dates.length === 0) return '日历记事'
  if (mode === 'week') {
    return `周记 (${formatShortMonthDay(dates[0])} - ${formatShortMonthDay(dates[dates.length - 1])})`
  }
  if (mode === 'month') {
    const [y, m] = dates[0].split('-')
    return `${y}年${Number(m)}月月记`
  }
  return `记事 (${formatShortMonthDay(dates[0])} - ${formatShortMonthDay(dates[dates.length - 1])})`
}

function selectPlannerPreset(mode: RangePresetMode) {
  plannerMode.value = mode
  if (mode === 'week') {
    selectedDates.value = getFullWeekDates(0)
  } else if (mode === 'month') {
    selectedDates.value = getMonthDates(0)
  } else {
    applyCustomRange()
  }
  titleInput.value = defaultTitleFor(mode, selectedDates.value)
}

function openPlanner() {
  showPlanner.value = !showPlanner.value
  if (showPlanner.value && !titleInput.value) {
    titleInput.value = defaultTitleFor(plannerMode.value, selectedDates.value)
  }
}

function applyCustomRange() {
  if (!customStart.value || !customEnd.value) return
  const res = enumerateBatchDates(customStart.value, customEnd.value, [1, 2, 3, 4, 5, 6, 7])
  if (!res.error) {
    selectedDates.value = res.dates
    titleInput.value = defaultTitleFor('custom', selectedDates.value)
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

function createJournal() {
  if (selectedDates.value.length === 0) return
  const title = titleInput.value.trim() || defaultTitleFor(plannerMode.value, selectedDates.value)
  const created = dataStore.createCalendarJournal({
    title,
    kind: plannerMode.value,
    dates: selectedDates.value,
  })
  showPlanner.value = false
  titleInput.value = ''
  appStore.openCalendarJournal(created.id)
  appStore.registerUndo(
    `创建「${created.title}」`,
    () => dataStore.softDeleteCalendarJournal(created.id),
    `已创建「${created.title}」`
  )
}

function removeJournal(journal: CalendarJournal) {
  dataStore.softDeleteCalendarJournal(journal.id)
  if (appStore.activeJournalId === journal.id) {
    appStore.activeJournalId = null
  }
  appStore.registerUndo('已删除记事', () => dataStore.restoreCalendarJournal(journal.id), '已移至回收站')
}

function journalContextMenu(): ContextActionItem[] {
  return [
    { id: 'open', label: '打开编辑' },
    { id: 'copy', label: '复制全部内容' },
    { id: 'delete', label: '删除', destructive: true, dividerBefore: true },
  ]
}

async function handleContextAction(journal: CalendarJournal, actionId: string) {
  if (actionId === 'open') {
    appStore.openCalendarJournal(journal.id)
  } else if (actionId === 'copy') {
    if (!journal.days.length) {
      appStore.showToast('当前没有可复制的日期', { variant: 'info' })
      return
    }
    const ok = await nativeBridge.writeClipboardText(formatJournalClipboard(journal.days))
    appStore.showToast(ok ? '已复制全部记事内容' : '复制失败，请重试', { variant: ok ? 'success' : 'destructive' })
  } else if (actionId === 'delete') {
    removeJournal(journal)
  }
}

function kindLabel(kind: CalendarJournal['kind']) {
  if (kind === 'week') return '周记'
  if (kind === 'month') return '月记'
  return '自定义'
}
</script>

<template>
  <MasterDetailShell
    :has-detail="hasDetail"
    empty-text="选择左侧周记或月记开始记录"
    empty-action-label="新建周记 / 月记"
    @empty-action="openPlanner"
  >
    <template #list="{ isSidebar }">
      <PageHeader title="日历记事" :subtitle="`${journals.length}`">
        <template #actions>
          <QdButton variant="primary" size="sm" @click="openPlanner">
            <CalendarPlus class="w-4 h-4" :stroke-width="1.75" />
            <span v-if="!isSidebar">新建周记 / 月记</span>
          </QdButton>
        </template>
      </PageHeader>

      <!-- Single-Document Journal Creator -->
      <div
        v-if="showPlanner"
        class="shrink-0 mb-3 p-3 bg-card border border-border rounded-[var(--radius)] space-y-2.5 shadow-2xs"
      >
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5">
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
            class="text-[13px] text-muted-foreground hover:text-foreground cursor-pointer"
            @click="showPlanner = false"
          >
            收起
          </button>
        </div>

        <div v-if="plannerMode === 'custom'" class="flex items-center gap-2 flex-wrap">
          <QdDatePicker v-model="customStart" placeholder="开始日期" class="h-8" @update:model-value="applyCustomRange" />
          <span class="text-[13px] text-muted-foreground">至</span>
          <QdDatePicker v-model="customEnd" placeholder="结束日期" class="h-8" @update:model-value="applyCustomRange" />
        </div>

        <div class="flex items-center gap-2">
          <QdInput
            v-model="titleInput"
            placeholder="记事名称"
            class="h-8 text-[14px]"
          />
          <QdDatePicker
            v-model="extraDateToAdd"
            placeholder="+ 增加日期"
            class="h-8 shrink-0"
            @update:model-value="addDateToPlan"
          />
        </div>

        <!-- Editable Dates List inside this Journal -->
        <div class="max-h-28 overflow-y-auto flex flex-wrap gap-1.5 pt-0.5">
          <span
            v-for="d in selectedDates"
            :key="d"
            class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-muted text-[12px] text-foreground tabular-nums"
          >
            <span>{{ formatShortMonthDay(d) }}</span>
            <button
              type="button"
              aria-label="移除日期"
              class="text-muted-foreground hover:text-destructive cursor-pointer"
              @click="removeDateFromPlan(d)"
            >
              <X class="w-3.5 h-3.5" />
            </button>
          </span>
        </div>

        <div class="flex items-center justify-between pt-2 border-t border-border/60">
          <span class="text-[13px] text-muted-foreground tabular-nums">
            包含 {{ selectedDates.length }} 天
          </span>
          <QdButton
            variant="primary"
            size="sm"
            :disabled="selectedDates.length === 0"
            @click="createJournal"
          >
            创建记事
          </QdButton>
        </div>
      </div>

      <!-- List of Single Journal Documents -->
      <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">
        <EmptyErrorState
          v-if="journals.length === 0 && !showPlanner"
          message="暂无日历记事"
          action-label="新建周记 / 月记"
          @action="openPlanner"
        />

        <div v-else class="space-y-1">
          <QdContextMenu
            v-for="journal in journals"
            :key="journal.id"
            :items="journalContextMenu()"
            @select="handleContextAction(journal, $event)"
          >
            <div
              role="button"
              tabindex="0"
              :class="
                cn(
                  'group px-3 py-2.5 flex items-center gap-2.5 rounded-[var(--radius)] transition-colors cursor-pointer',
                  appStore.activeJournalId === journal.id
                    ? 'bg-accent text-accent-foreground'
                    : 'hover:bg-muted/70'
                )
              "
              @click="appStore.openCalendarJournal(journal.id)"
              @keydown.enter="appStore.openCalendarJournal(journal.id)"
            >
              <CalendarDays class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />

              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2">
                  <span class="text-[14px] leading-[20px] font-medium truncate">
                    {{ journal.title }}
                  </span>
                  <span class="px-1.5 py-0.5 rounded bg-muted text-[12px] text-muted-foreground shrink-0">
                    {{ kindLabel(journal.kind) }}
                  </span>
                </div>
                <div class="mt-0.5 text-[12px] text-muted-foreground tabular-nums">
                  {{ journal.days.length }} 天 · {{ formatRelativeTime(journal.updatedAt) }}
                </div>
              </div>

              <button
                v-if="!isSidebar"
                type="button"
                aria-label="删除"
                title="删除"
                class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-7 h-7 rounded flex items-center justify-center hover:bg-secondary text-destructive cursor-pointer shrink-0"
                @click.stop="removeJournal(journal)"
              >
                <Trash2 class="w-4 h-4" :stroke-width="1.75" />
              </button>
            </div>
          </QdContextMenu>
        </div>
      </div>
    </template>

    <template #detail="{ collapsed, canCollapse, toggleSidebar }">
      <CalendarJournalEditorView
        :embedded="canCollapse"
        :sidebar-collapsed="collapsed"
        @toggle-sidebar="toggleSidebar"
      />
    </template>
  </MasterDetailShell>
</template>
