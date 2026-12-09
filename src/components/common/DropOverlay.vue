<script setup lang="ts">
import { computed, ref } from 'vue'
import { FileText, ListTodo, Bell } from 'lucide-vue-next'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { computeReminderPreset } from '@/utils/dateUtils'
import { splitTextToTodos } from '@/utils/taskSplitter'

type DropTarget = 'note' | 'todo' | 'reminder'

const appStore = useAppStore()
const dataStore = useDataStore()

const hoveredTarget = ref<DropTarget | null>(null)
const errorHint = ref<string | null>(null)

const oneHourDisplay = computed(() =>
  computeReminderPreset('1h', {
    tonightTime: dataStore.settings.reminderTonightTime,
    tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
  }).displayText
)

const footerHint = computed(() => {
  if (errorHint.value) return errorHint.value
  if (hoveredTarget.value === 'note') return '松开鼠标：保留原文并创建笔记'
  if (hoveredTarget.value === 'todo') return '松开后智能拆分待办'
  if (hoveredTarget.value === 'reminder') return `松开鼠标：设置 ${oneHourDisplay.value} 提醒`
  return '拖到上方任一目标保存，移出窗口自动取消'
})

function onDragOverTarget(e: DragEvent, target: DropTarget) {
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  hoveredTarget.value = target
  errorHint.value = null
}

function extractDroppedText(dt: DataTransfer | null): string {
  if (!dt) return ''
  const plain = dt.getData('text/plain')?.trim()
  if (plain) return plain
  const uri = dt.getData('text/uri-list')?.trim()
  if (uri) return uri
  const html = dt.getData('text/html')?.trim()
  if (html) {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return doc.body.textContent?.trim() || ''
  }
  return ''
}

function onDropTarget(e: DragEvent, target: DropTarget) {
  e.preventDefault()
  e.stopPropagation()

  const text = extractDroppedText(e.dataTransfer)
  hoveredTarget.value = null
  appStore.dropOverlayOpen = false

  if (!text) {
    appStore.showToast('暂不支持此内容，仅支持拖入纯文本', { variant: 'warning' })
    return
  }

  if (text.length > 256 * 1024) {
    appStore.showToast('拖入文本过大，请分段保存', { variant: 'warning' })
    return
  }

  if (target === 'note') {
    const created = dataStore.createNote(text)
    appStore.registerUndo('拖入创建笔记', () => dataStore.permanentlyDeleteNote(created.id), '已创建笔记')
    return
  }

  if (target === 'reminder') {
    const preset = computeReminderPreset('1h', {
      tonightTime: dataStore.settings.reminderTonightTime,
      tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
    })
    const created = dataStore.createReminder({
      content: text.slice(0, 200),
      fireAtUtc: preset.fireAtUtc,
    })
    appStore.showToast(`已设置 ${preset.displayText} 提醒`, {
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
    return
  }

  // target === 'todo'
  const split = splitTextToTodos(text)
  if (split.candidates.length === 0) {
    appStore.showToast('未识别到有效待办文本', { variant: 'warning' })
    return
  }

  if (split.confidence === 'high' && split.candidates.length === 1) {
    const created = dataStore.createTask({
      title: split.candidates[0].title,
      description: split.candidates[0].description,
    })
    appStore.registerUndo('拖入创建待办', () => dataStore.permanentlyDeleteTask(created.id), '已创建 1 条待办')
  } else if (split.confidence === 'high' && split.candidates.length > 1) {
    const batch = dataStore.createTasksBatch({
      candidates: split.candidates,
      createAsGroup: true,
    })
    appStore.registerUndo(
      `拖入创建 ${batch.createdTasks.length} 条待办`,
      () => dataStore.undoTaskBatch(batch.batchId, batch.group?.id ?? null),
      `已创建 ${batch.createdTasks.length} 条待办`
    )
  } else {
    // Ambiguous split -> open W04 preview for user confirmation
    appStore.openBatchTodoPreview(text, split)
  }
}
</script>

<template>
  <div
    class="absolute inset-0 z-30 bg-background/96 p-3 flex flex-col justify-between select-none"
    @dragover.prevent
    @drop.prevent="appStore.dropOverlayOpen = false; hoveredTarget = null"
  >
    <div class="text-[13px] font-medium text-foreground">
      拖到下方目标，快速保存
    </div>

    <!-- Strictly 3 equal targets: Note, Todo, Reminder (NEVER Clipboard, UI09) -->
    <div class="grid grid-cols-3 gap-2.5 my-2 flex-1 max-h-[120px]">
      <div
        class="rounded-[var(--app-popover-radius)] flex flex-col items-center justify-center gap-1 p-2 transition-colors border-2"
        :class="
          hoveredTarget === 'note'
            ? 'border-primary bg-accent text-accent-foreground'
            : 'border-dashed border-input bg-card text-foreground'
        "
        @dragover="onDragOverTarget($event, 'note')"
        @dragleave="hoveredTarget = null"
        @drop="onDropTarget($event, 'note')"
      >
        <FileText class="w-5 h-5 text-primary" :stroke-width="1.75" />
        <span class="text-[13px] font-semibold">创建笔记</span>
        <span class="text-[11px] text-muted-foreground">保留原文</span>
      </div>

      <div
        class="rounded-[var(--app-popover-radius)] flex flex-col items-center justify-center gap-1 p-2 transition-colors border-2"
        :class="
          hoveredTarget === 'todo'
            ? 'border-primary bg-accent text-accent-foreground'
            : 'border-dashed border-input bg-card text-foreground'
        "
        @dragover="onDragOverTarget($event, 'todo')"
        @dragleave="hoveredTarget = null"
        @drop="onDropTarget($event, 'todo')"
      >
        <ListTodo class="w-5 h-5 text-primary" :stroke-width="1.75" />
        <span class="text-[13px] font-semibold">创建待办</span>
        <span class="text-[11px] text-muted-foreground">智能拆分</span>
      </div>

      <div
        class="rounded-[var(--app-popover-radius)] flex flex-col items-center justify-center gap-1 p-2 transition-colors border-2"
        :class="
          hoveredTarget === 'reminder'
            ? 'border-primary bg-accent text-accent-foreground'
            : 'border-dashed border-input bg-card text-foreground'
        "
        @dragover="onDragOverTarget($event, 'reminder')"
        @dragleave="hoveredTarget = null"
        @drop="onDropTarget($event, 'reminder')"
      >
        <Bell class="w-5 h-5 text-warning" :stroke-width="1.75" />
        <span class="text-[13px] font-semibold">1 小时后提醒</span>
        <span class="text-[11px] text-muted-foreground tabular-nums">{{ oneHourDisplay }}</span>
      </div>
    </div>

    <div class="text-[11px] text-muted-foreground text-center tabular-nums">
      {{ footerHint }}
    </div>
  </div>
</template>
