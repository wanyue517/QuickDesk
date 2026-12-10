<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  FileText,
  ListTodo,
  Bell,
  CalendarDays,
  Clock,
  Pin,
  MoreHorizontal,
  ClipboardPaste,
  Clipboard,
  Sparkles,
} from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import QdContextMenu from '@/components/ui/QdContextMenu.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { useImeGuard } from '@/utils/ime'
import { computeReminderPreset, formatRelativeTime, todayLocalDate } from '@/utils/dateUtils'
import { splitTextToTodos } from '@/utils/taskSplitter'
import { nativeBridge } from '@/services/bridge'

type CaptureMode = 'note' | 'todo' | 'reminder'

const appStore = useAppStore()
const dataStore = useDataStore()
const { onCompositionStart, onCompositionEnd, shouldIgnoreKey } = useImeGuard()

const mode = ref<CaptureMode>('note')
const inputText = ref('')
const saving = ref(false)
const saveError = ref<string | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)

// Default reminder preset for quick capture (+1h)
const quickReminderFireAt = ref(
  computeReminderPreset('1h', {
    tonightTime: dataStore.settings.reminderTonightTime,
    tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
  })
)

const draftKeyFor = (m: CaptureMode) =>
  m === 'note' ? 'quick_note' : m === 'todo' ? 'quick_todo' : 'quick_reminder'

function switchMode(nextMode: CaptureMode) {
  if (nextMode === mode.value) return
  const currentText = inputText.value
  const existingTargetDraft = dataStore.getDraft(draftKeyFor(nextMode))
  // Preserve input when switching unless target already has an unsaved non-empty draft
  if (existingTargetDraft && !currentText.trim()) {
    inputText.value = existingTargetDraft
  } else if (currentText.trim() && !existingTargetDraft) {
    dataStore.setDraft(draftKeyFor(nextMode), currentText)
  }
  mode.value = nextMode
  if (nextMode === 'reminder') {
    quickReminderFireAt.value = computeReminderPreset('1h', {
      tonightTime: dataStore.settings.reminderTonightTime,
      tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
    })
  }
  void nextTick(() => textareaRef.value?.focus())
}

watch(inputText, (val) => {
  dataStore.setDraft(draftKeyFor(mode.value), val)
  saveError.value = null
})

watch(
  () => appStore.quickCaptureFocusTick,
  () => {
    void nextTick(() => textareaRef.value?.focus())
  }
)

onMounted(() => {
  inputText.value = dataStore.getDraft(draftKeyFor(mode.value))
  void nextTick(() => textareaRef.value?.focus())
})

const placeholderText = computed(() => {
  if (mode.value === 'todo') return '输入待办内容…'
  if (mode.value === 'reminder') return '输入提醒内容…'
  return '记点什么…'
})

async function handleSave() {
  const text = inputText.value.trim()
  if (!text || saving.value) {
    // PRD: blank note/todo does not create, keeps focus
    textareaRef.value?.focus()
    return
  }

  saving.value = true
  saveError.value = null
  try {
    if (mode.value === 'note') {
      const created = dataStore.createNote(text)
      inputText.value = ''
      dataStore.setDraft('quick_note', '')
      appStore.registerUndo(
        '创建笔记',
        () => dataStore.permanentlyDeleteNote(created.id),
        '已创建笔记'
      )
    } else if (mode.value === 'todo') {
      if (text.includes('\n')) {
        const split = splitTextToTodos(text)
        if (split.candidates.length > 1 && split.confidence !== 'high') {
          appStore.openBatchTodoPreview(text, split)
          saving.value = false
          return
        }
        if (split.candidates.length > 1 && split.confidence === 'high') {
          const batch = dataStore.createTasksBatch({
            candidates: split.candidates,
            createAsGroup: true,
          })
          inputText.value = ''
          dataStore.setDraft('quick_todo', '')
          appStore.registerUndo(
            `创建 ${batch.createdTasks.length} 条待办`,
            () => dataStore.undoTaskBatch(batch.batchId, batch.group?.id ?? null),
            `已创建 ${batch.createdTasks.length} 条待办`
          )
        } else {
          const created = dataStore.createTask({ title: text })
          inputText.value = ''
          dataStore.setDraft('quick_todo', '')
          appStore.registerUndo(
            '创建待办',
            () => dataStore.permanentlyDeleteTask(created.id),
            '已创建待办'
          )
        }
      } else {
        const created = dataStore.createTask({ title: text })
        inputText.value = ''
        dataStore.setDraft('quick_todo', '')
        appStore.registerUndo(
          '创建待办',
          () => dataStore.permanentlyDeleteTask(created.id),
          '已创建待办'
        )
      }
    } else {
      const fire = computeReminderPreset('1h', {
        tonightTime: dataStore.settings.reminderTonightTime,
        tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
      })
      const created = dataStore.createReminder({
        content: text,
        fireAtUtc: fire.fireAtUtc,
      })
      inputText.value = ''
      dataStore.setDraft('quick_reminder', '')
      appStore.showToast(`已设置 ${fire.displayText} 提醒`, {
        duration: 8000,
        secondaryAction: {
          label: '改时间',
          onClick: () => appStore.openReminderForm({ reminderId: created.id }),
        },
        action: {
          label: '撤销',
          onClick: () => dataStore.softDeleteReminder(created.id),
        },
      })
    }

    if (dataStore.settings.afterSaveBehavior === 'hide') {
      await nativeBridge.hideWindow()
    } else {
      void nextTick(() => textareaRef.value?.focus())
    }
  } catch (err) {
    saveError.value = err instanceof Error ? err.message : '保存失败，请重试'
  } finally {
    saving.value = false
  }
}

function onKeydown(e: KeyboardEvent) {
  if (shouldIgnoreKey(e)) return
  if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
    e.preventDefault()
    void handleSave()
    return
  }
  if (mode.value === 'todo' && e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault()
    void handleSave()
  }
}

async function importFromClipboard() {
  const text = await nativeBridge.readClipboardText()
  if (!text || !text.trim()) {
    appStore.showToast('当前剪贴板没有可用文本', { variant: 'info' })
    return
  }
  inputText.value = inputText.value ? `${inputText.value}\n${text}` : text
  void nextTick(() => textareaRef.value?.focus())
}

// Mixed recent records (notes, tasks, reminders, calendar entries)
interface RecentRecord {
  id: string
  kind: 'note' | 'task' | 'reminder' | 'calendar'
  title: string
  updatedAt: string
  pinned?: boolean
  completed?: boolean
}

const recentRecords = computed<RecentRecord[]>(() => {
  const list: RecentRecord[] = []
  for (const n of dataStore.activeNotes.slice(0, 6)) {
    list.push({ id: n.id, kind: 'note', title: n.title, updatedAt: n.updatedAt, pinned: n.pinned })
  }
  for (const t of dataStore.activeTasks.filter((t) => t.status === 'pending').slice(0, 6)) {
    list.push({ id: t.id, kind: 'task', title: t.title, updatedAt: t.updatedAt, pinned: t.pinned })
  }
  for (const r of dataStore.activeReminders.filter((r) => r.status === 'scheduled' || r.status === 'due').slice(0, 4)) {
    list.push({ id: r.id, kind: 'reminder', title: r.content, updatedAt: r.updatedAt })
  }
  for (const c of dataStore.activeCalendarEntries.slice(0, 4)) {
    list.push({
      id: c.id,
      kind: 'calendar',
      title: c.title || `${c.localDate} 记事`,
      updatedAt: c.updatedAt,
    })
  }
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8)
})

const todayPendingSummary = computed(() => {
  const today = todayLocalDate()
  const dueTasks = dataStore.activeTasks.filter(
    (t) => t.status === 'pending' && t.dueDate && t.dueDate <= today
  ).length
  const dueRem = dataStore.dueReminders.length
  if (dueTasks === 0 && dueRem === 0) return ''
  const parts: string[] = []
  if (dueRem > 0) parts.push(`${dueRem} 条到期提醒`)
  if (dueTasks > 0) parts.push(`${dueTasks} 条今日待办`)
  return parts.join(' · ')
})

function openRecord(rec: RecentRecord) {
  if (rec.kind === 'note') appStore.openNoteEditor(rec.id)
  else if (rec.kind === 'task') appStore.openTaskDetail(rec.id)
  else if (rec.kind === 'reminder') appStore.openReminderForm({ reminderId: rec.id })
  else if (rec.kind === 'calendar') appStore.openCalendarEntryEditor(rec.id)
}

function getRowMenu(rec: RecentRecord): DropdownActionItem[] {
  const items: DropdownActionItem[] = []
  if (rec.kind === 'note') {
    items.push({ id: 'pin', label: rec.pinned ? '取消置顶' : '置顶' })
    items.push({ id: 'to_todo', label: '转为待办' })
  }
  items.push({ id: 'delete', label: '删除', destructive: true, dividerBefore: items.length > 0 })
  return items
}

function handleRowMenu(rec: RecentRecord, actionId: string) {
  if (actionId === 'pin' && rec.kind === 'note') {
    dataStore.updateNote(rec.id, { pinned: !rec.pinned })
  } else if (actionId === 'to_todo' && rec.kind === 'note') {
    const note = dataStore.notes.find((n) => n.id === rec.id)
    if (note) {
      const split = splitTextToTodos(note.markdown)
      if (split.candidates.length > 1) {
        appStore.openBatchTodoPreview(note.markdown, split)
      } else {
        dataStore.createTask({ title: note.title })
        appStore.showToast('已转为待办')
      }
    }
  } else if (actionId === 'delete') {
    if (rec.kind === 'note') {
      dataStore.softDeleteNote(rec.id)
      appStore.registerUndo('删除笔记', () => dataStore.restoreNote(rec.id), '已移至回收站')
    } else if (rec.kind === 'task') {
      dataStore.softDeleteTask(rec.id)
      appStore.registerUndo('删除待办', () => dataStore.restoreTask(rec.id), '已移至回收站')
    } else if (rec.kind === 'reminder') {
      dataStore.softDeleteReminder(rec.id)
      appStore.showToast('已取消并删除提醒')
    } else if (rec.kind === 'calendar') {
      dataStore.softDeleteCalendarEntry(rec.id)
      appStore.showToast('已移至回收站')
    }
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <!-- Quick Input Container (Elevated Paper card + compact action footer) -->
    <div class="shrink-0 bg-card border border-input/90 focus-within:border-ring focus-within:shadow-sm shadow-2xs rounded-[var(--app-popover-radius)] transition-all overflow-hidden">
      <textarea
        ref="textareaRef"
        v-model="inputText"
        rows="3"
        :placeholder="placeholderText"
        class="w-full min-h-[76px] max-h-[120px] px-3 pt-2.5 pb-1.5 text-[14px] leading-[22px] bg-transparent text-foreground placeholder:text-muted-foreground outline-none resize-none"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
        @keydown="onKeydown"
      />
      <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 border-t border-border/70 bg-card">
        <div class="flex items-center gap-1" role="tablist" aria-label="记录类型">
          <button
            v-for="item in [
              { id: 'note', label: '笔记' },
              { id: 'todo', label: '待办' },
              { id: 'reminder', label: '提醒' },
            ]"
            :key="item.id"
            type="button"
            role="tab"
            :aria-selected="mode === item.id"
            class="px-2.5 py-1 text-[13px] leading-[19px] rounded-[var(--radius)] transition-colors cursor-pointer"
            :class="
              mode === item.id
                ? 'bg-accent text-accent-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted'
            "
            @click="switchMode(item.id as CaptureMode)"
          >
            {{ item.label }}
          </button>

          <button
            v-if="mode === 'reminder'"
            type="button"
            class="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] text-primary hover:underline cursor-pointer tabular-nums"
            title="自定义提醒时间"
            @click="appStore.openReminderForm({ content: inputText })"
          >
            <Clock class="w-3 h-3" :stroke-width="1.75" />
            <span>{{ quickReminderFireAt.displayText }}</span>
          </button>
        </div>

        <div class="flex items-center gap-1">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-6 w-6"
            title="导入当前剪贴板"
            aria-label="导入当前剪贴板"
            @click="importFromClipboard"
          >
            <ClipboardPaste class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
          </QdButton>
          <QdButton
            variant="primary"
            size="sm"
            class="h-6 px-2.5"
            :loading="saving"
            @click="handleSave"
          >
            保存
          </QdButton>
        </div>
      </div>
    </div>

    <p v-if="saveError" class="mt-1 text-[12px] text-destructive">
      {{ saveError }}
    </p>

    <!-- Quick Access Entries for All Modules -->
    <div class="shrink-0 mt-3 grid grid-cols-3 sm:grid-cols-6 gap-2">
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-[var(--radius)] bg-card border border-border hover:bg-muted/80 hover:border-ring/50 text-[13px] font-medium text-foreground whitespace-nowrap transition-colors cursor-pointer"
        @click="appStore.navigateTab('notes')"
      >
        <FileText class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
        <span>笔记</span>
      </button>
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-[var(--radius)] bg-card border border-border hover:bg-muted/80 hover:border-ring/50 text-[13px] font-medium text-foreground whitespace-nowrap transition-colors cursor-pointer"
        @click="appStore.navigateTab('todos')"
      >
        <ListTodo class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
        <span>待办</span>
      </button>
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-[var(--radius)] bg-card border border-border hover:bg-muted/80 hover:border-ring/50 text-[13px] font-medium text-foreground whitespace-nowrap transition-colors cursor-pointer"
        @click="appStore.navigateTab('reminders')"
      >
        <Bell class="w-4 h-4 text-warning shrink-0" :stroke-width="1.75" />
        <span>提醒</span>
      </button>
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-[var(--radius)] bg-card border border-border hover:bg-muted/80 hover:border-ring/50 text-[13px] font-medium text-foreground whitespace-nowrap transition-colors cursor-pointer"
        @click="appStore.navigateTab('calendar')"
      >
        <CalendarDays class="w-4 h-4 text-info shrink-0" :stroke-width="1.75" />
        <span>周记/月记</span>
      </button>
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-[var(--radius)] bg-card border border-border hover:bg-muted/80 hover:border-ring/50 text-[13px] font-medium text-foreground whitespace-nowrap transition-colors cursor-pointer"
        @click="appStore.navigateTab('clipboard')"
      >
        <Clipboard class="w-4 h-4 text-muted-foreground shrink-0" :stroke-width="1.75" />
        <span>剪贴板</span>
      </button>
      <button
        type="button"
        class="flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-[var(--radius)] bg-card border border-border hover:bg-muted/80 hover:border-ring/50 text-[13px] font-medium text-foreground whitespace-nowrap transition-colors cursor-pointer"
        @click="appStore.openAiPanel({ mode: 'global', label: '', text: '' })"
      >
        <Sparkles class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
        <span>AI 助手</span>
      </button>
    </div>

    <!-- Lightweight Recent Header -->
    <div class="shrink-0 mt-3 mb-1.5 flex items-center justify-between gap-2">
      <div class="flex items-center gap-2 min-w-0">
        <span class="text-[13px] leading-[19px] font-medium text-muted-foreground">最近记录</span>
        <span
          v-if="todayPendingSummary"
          class="text-[12px] leading-[18px] text-warning truncate tabular-nums"
        >
          {{ todayPendingSummary }}
        </span>
      </div>
      <button
        type="button"
        class="text-[13px] leading-[19px] text-primary hover:underline cursor-pointer shrink-0"
        @click="appStore.searchOpen = true"
      >
        全部记录
      </button>
    </div>

    <!-- Compact Recent List (continuous rows, no stacked cards) -->
    <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">
      <EmptyErrorState
        v-if="recentRecords.length === 0"
        message="还没有记录，先记下一个想法"
      />
      <div v-else class="space-y-1">
        <QdContextMenu
          v-for="rec in recentRecords"
          :key="`${rec.kind}-${rec.id}`"
          :items="getRowMenu(rec)"
          @select="handleRowMenu(rec, $event)"
        >
          <div
            role="button"
            tabindex="0"
            class="group min-h-[var(--app-row-height)] px-3 py-2 flex items-center gap-2.5 rounded-[var(--radius)] hover:bg-muted/70 transition-colors cursor-pointer"
            @click="openRecord(rec)"
            @keydown.enter="openRecord(rec)"
          >
            <FileText v-if="rec.kind === 'note'" class="w-4 h-4 text-muted-foreground shrink-0" :stroke-width="1.75" />
            <ListTodo v-else-if="rec.kind === 'task'" class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
            <Bell v-else-if="rec.kind === 'reminder'" class="w-4 h-4 text-warning shrink-0" :stroke-width="1.75" />
            <CalendarDays v-else class="w-4 h-4 text-info shrink-0" :stroke-width="1.75" />

            <span class="flex-1 min-w-0 truncate text-[14px] leading-[22px] text-foreground">
              {{ rec.title }}
            </span>

            <Pin v-if="rec.pinned" class="w-3.5 h-3.5 text-primary shrink-0" :stroke-width="1.75" />

            <span class="text-[12px] leading-[18px] text-muted-foreground shrink-0 tabular-nums">
              {{ formatRelativeTime(rec.updatedAt) }}
            </span>

            <div class="w-7 flex justify-end shrink-0" @click.stop>
              <QdDropdown :items="getRowMenu(rec)" @select="handleRowMenu(rec, $event)">
                <button
                  type="button"
                  aria-label="更多"
                  class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-7 h-7 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
                >
                  <MoreHorizontal class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
                </button>
              </QdDropdown>
            </div>
          </div>
        </QdContextMenu>
      </div>
    </div>
  </div>
</template>
