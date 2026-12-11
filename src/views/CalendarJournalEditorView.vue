<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { CheckCircle2, Circle, Copy, PanelLeftClose, PanelLeftOpen, RotateCcw, Sparkles, Trash2, X } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import QdDatePicker from '@/components/ui/QdDatePicker.vue'
import QdPopover from '@/components/ui/QdPopover.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { formatChineseDateHeading } from '@/utils/dateUtils'
import { formatJournalClipboard } from '@/utils/journalClipboard'
import { nativeBridge } from '@/services/bridge'
import type { CalendarJournalDay } from '@/types/models'

const props = withDefaults(
  defineProps<{
    embedded?: boolean
    sidebarCollapsed?: boolean
  }>(),
  {
    embedded: false,
    sidebarCollapsed: false,
  }
)

const emit = defineEmits<{
  toggleSidebar: []
}>()

const appStore = useAppStore()
const dataStore = useDataStore()

const journal = computed(() =>
  dataStore.calendarJournals.find((j) => j.id === appStore.activeJournalId && !j.deletedAt) || null
)

const titleInput = ref('')
const dateToAdd = ref<string | null>(null)
const daysContainerRef = ref<HTMLElement | null>(null)
const removedPopoverOpen = ref(false)
const pendingRemoveDay = ref<CalendarJournalDay | null>(null)
const removeDayConfirmOpen = ref(false)

const removedDays = computed(() => journal.value?.removedDays || [])

function autoSizeTextarea(el: HTMLTextAreaElement) {
  el.style.height = 'auto'
  el.style.height = `${Math.max(el.scrollHeight, 76)}px`
}

function resizeAllDayTextareas() {
  void nextTick(() => {
    const container = daysContainerRef.value
    if (!container) return
    const areas = container.querySelectorAll<HTMLTextAreaElement>('textarea[data-auto-grow="true"]')
    areas.forEach(autoSizeTextarea)
  })
}

watch(
  journal,
  (j) => {
    if (j) {
      titleInput.value = j.title
      resizeAllDayTextareas()
    }
  },
  { immediate: true }
)

watch(
  () => journal.value?.days.length,
  () => resizeAllDayTextareas()
)

onMounted(() => resizeAllDayTextareas())

async function copyJournal() {
  if (!journal.value?.days.length) return
  const ok = await nativeBridge.writeClipboardText(formatJournalClipboard(journal.value.days))
  appStore.showToast(ok ? '已复制全部记事内容' : '复制失败，请重试', {
    variant: ok ? 'success' : 'destructive',
  })
}

function saveTitle() {
  if (!journal.value) return
  dataStore.updateCalendarJournalTitle(journal.value.id, titleInput.value)
}

function handleAddDay(d: string | null) {
  if (!journal.value || !d) return
  dataStore.addDayToJournal(journal.value.id, d)
  dateToAdd.value = null
}

function performRemoveDay(dayId: string) {
  if (!journal.value) return
  const journalId = journal.value.id
  const removed = dataStore.removeDayFromJournal(journalId, dayId)
  if (!removed) return
  appStore.registerUndo(
    `已移除 ${removed.localDate}`,
    () => {
      dataStore.restoreDayToJournal(journalId, removed)
      resizeAllDayTextareas()
    },
    '可在右上角「已移除」找回'
  )
}

function handleRemoveDay(day: CalendarJournalDay) {
  if (!journal.value) return
  if (day.content.trim().length > 0) {
    pendingRemoveDay.value = day
    removeDayConfirmOpen.value = true
    return
  }
  performRemoveDay(day.id)
}

function confirmRemoveDay() {
  if (!pendingRemoveDay.value) return
  performRemoveDay(pendingRemoveDay.value.id)
  pendingRemoveDay.value = null
}

function handleRestoreRemovedDay(dayId: string) {
  if (!journal.value) return
  dataStore.restoreDayToJournal(journal.value.id, dayId)
  resizeAllDayTextareas()
  if ((journal.value.removedDays?.length || 0) === 0) {
    removedPopoverOpen.value = false
  }
}

function deleteJournal() {
  if (!journal.value) return
  const id = journal.value.id
  dataStore.softDeleteCalendarJournal(id)
  appStore.activeJournalId = null
  appStore.registerUndo('已删除记事', () => dataStore.restoreCalendarJournal(id), '已移至回收站')
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      :title="journal ? journal.title : '日历记事'"
      :subtitle="journal ? `${journal.days.length} 天` : ''"
      show-back
      back-label="返回列表"
      @back="saveTitle(); appStore.activeJournalId = null"
    >
      <template v-if="props.embedded" #leading>
        <QdTooltip :content="props.sidebarCollapsed ? '展开列表' : '收起列表'">
          <QdButton
            variant="ghost"
            size="icon"
            class="text-muted-foreground"
            @click="emit('toggleSidebar')"
          >
            <PanelLeftOpen v-if="props.sidebarCollapsed" class="w-[18px] h-[18px]" :stroke-width="1.75" />
            <PanelLeftClose v-else class="w-[18px] h-[18px]" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
      </template>
      <template #actions>
        <QdButton
          v-if="journal"
          variant="ghost"
          size="icon"
          title="复制全部记事内容"
          aria-label="复制全部记事内容"
          :disabled="journal.days.length === 0"
          @click="copyJournal"
        >
          <Copy class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
        <QdButton
          v-if="journal"
          variant="ghost"
          size="icon"
          title="针对此记事使用 AI"
          aria-label="AI 助手"
          @click="
            appStore.openAiPanel({
              mode: 'context',
              sourceType: 'journal',
              sourceId: journal.id,
              label: journal.title,
              text: journal.days.map((d) => `${d.localDate}: ${d.content || '（空）'}`).join('\n'),
            })
          "
        >
          <Sparkles class="w-4 h-4 text-primary" :stroke-width="1.75" />
        </QdButton>
        <QdPopover
          v-if="journal && removedDays.length > 0"
          v-model:open="removedPopoverOpen"
          align="end"
          content-class="w-72 p-2"
        >
          <template #trigger>
            <QdButton
              variant="ghost"
              size="sm"
              class="h-8 px-2 text-[12px] text-muted-foreground hover:text-foreground"
              title="找回已移除的日期"
            >
              <RotateCcw class="w-3.5 h-3.5" :stroke-width="1.75" />
              <span class="tabular-nums">已移除 ({{ removedDays.length }})</span>
            </QdButton>
          </template>
          <div class="space-y-1.5">
            <div class="flex items-center justify-between px-1 pb-1 border-b border-border/70">
              <span class="text-[12px] font-medium text-foreground">已移除的日期</span>
              <button
                type="button"
                class="text-[11px] text-muted-foreground hover:text-destructive cursor-pointer"
                @click="dataStore.clearRemovedDaysFromJournal(journal.id); removedPopoverOpen = false"
              >
                清空
              </button>
            </div>
            <div class="max-h-56 overflow-y-auto space-y-1">
              <div
                v-for="item in removedDays"
                :key="item.id"
                class="p-2 rounded-[var(--radius)] bg-card border border-border/70 flex items-start justify-between gap-2"
              >
                <div class="min-w-0 flex-1">
                  <div class="text-[12px] font-medium text-foreground tabular-nums">
                    {{ formatChineseDateHeading(item.localDate) }}
                    <span class="text-muted-foreground font-normal ml-1">{{ item.localDate }}</span>
                  </div>
                  <div class="text-[11px] text-muted-foreground truncate mt-0.5">
                    {{ item.content.trim() || '空白日期' }}
                  </div>
                </div>
                <QdButton
                  variant="secondary"
                  size="sm"
                  class="h-6 px-2 text-[11px] shrink-0"
                  @click="handleRestoreRemovedDay(item.id)"
                >
                  恢复
                </QdButton>
              </div>
            </div>
          </div>
        </QdPopover>
        <QdDatePicker
          v-if="journal"
          v-model="dateToAdd"
          placeholder="+ 添加一天"
          class="h-8 text-[13px]"
          @update:model-value="handleAddDay"
        />
        <QdButton
          v-if="journal"
          variant="ghost"
          size="icon"
          title="删除整份记事"
          aria-label="删除整份记事"
          @click="deleteJournal"
        >
          <Trash2 class="w-4 h-4 text-destructive" :stroke-width="1.75" />
        </QdButton>
      </template>
    </PageHeader>

    <EmptyErrorState
      v-if="!journal"
      variant="error"
      message="未找到该记事"
      action-label="返回列表"
      @action="appStore.activeJournalId = null"
    />

    <template v-else>
      <!-- Editable Journal Title -->
      <div class="shrink-0 mb-3">
        <input
          v-model="titleInput"
          type="text"
          placeholder="输入记事标题"
          class="w-full px-3 py-1.5 text-[15px] font-semibold bg-card border border-border rounded-[var(--radius)] text-foreground outline-none focus:border-ring"
          @blur="saveTitle"
        />
      </div>

      <!-- Vertically Scrolling Day-by-Day Content Blocks -->
      <div ref="daysContainerRef" class="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1">
        <EmptyErrorState
          v-if="journal.days.length === 0"
          message="当前没有日期，点击右上角「+ 添加一天」加入日期"
        />

        <div
          v-for="day in journal.days"
          :key="day.id"
          class="bg-card border border-border rounded-[var(--radius)] overflow-hidden shadow-2xs"
        >
          <!-- Day Header -->
          <div class="px-3 py-2 bg-muted/40 border-b border-border/70 flex items-center justify-between gap-2">
            <button
              type="button"
              class="inline-flex items-center gap-2 text-[14px] font-medium text-foreground cursor-pointer"
              @click="dataStore.updateJournalDay(journal.id, day.id, { completed: !day.completed })"
            >
              <CheckCircle2
                v-if="day.completed"
                class="w-4 h-4 text-success shrink-0"
                :stroke-width="1.75"
              />
              <Circle
                v-else
                class="w-4 h-4 text-muted-foreground shrink-0"
                :stroke-width="1.75"
              />
              <span class="tabular-nums">{{ formatChineseDateHeading(day.localDate) }}</span>
              <span class="text-[12px] text-muted-foreground font-normal tabular-nums">{{ day.localDate }}</span>
            </button>

            <button
              type="button"
              title="移除这一天"
              aria-label="移除这一天"
              class="w-7 h-7 rounded-[var(--radius)] flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-muted cursor-pointer transition-colors"
              @click="handleRemoveDay(day)"
            >
              <X class="w-4 h-4" :stroke-width="1.75" />
            </button>
          </div>

          <!-- Auto-Extending Day Writing Area (no internal scrollbars) -->
          <textarea
            data-auto-grow="true"
            :value="day.content"
            rows="3"
            placeholder="记录当天内容…"
            class="w-full px-3 py-2.5 text-[14px] leading-[22px] bg-transparent text-foreground placeholder:text-muted-foreground outline-none resize-none overflow-hidden min-h-[76px]"
            @input="
              (e) => {
                const el = e.target as HTMLTextAreaElement
                autoSizeTextarea(el)
                dataStore.updateJournalDay(journal!.id, day.id, { content: el.value })
              }
            "
          />
        </div>
      </div>
    </template>

    <ConfirmDialog
      v-model:open="removeDayConfirmOpen"
      title="移除这一天"
      :description="pendingRemoveDay ? `确定移除 ${pendingRemoveDay.localDate} 的内容吗？移除后可立即撤销，或在右上角「已移除」中随时恢复。` : ''"
      confirm-label="移除"
      destructive
      @confirm="confirmRemoveDay"
    />
  </div>
</template>
