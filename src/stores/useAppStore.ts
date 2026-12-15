import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type {
  AiContext,
  NavTab,
  PageId,
  SplitResult,
  ToastItem,
  UndoRecord,
  WindowMode,
} from '@/types/models'
import { createUuid } from '@/utils/cn'
import { nativeBridge } from '@/services/bridge'
import { todayLocalDate } from '@/utils/dateUtils'

export interface BatchTodoDraftState {
  rawText: string
  splitResult: SplitResult
  returnTab: NavTab
}

export const useAppStore = defineStore('app', () => {
  // Primary navigation & route state
  const activeTab = ref<NavTab>('home')
  const currentPage = ref<PageId>('U01')
  const previousTab = ref<NavTab>('home')

  // Entity selection for master-detail views
  const activeNoteId = ref<string | null>(null)
  const activeTaskGroupId = ref<string | null>(null)
  const activeTaskId = ref<string | null>(null)
  const activeReminderId = ref<string | null>(null)
  const creatingReminder = ref(false)
  const activeReminderDraftText = ref<string>('')
  const activeReminderTarget = ref<{
    targetType: 'standalone' | 'note' | 'task' | 'calendar'
    targetId: string | null
  }>({ targetType: 'standalone', targetId: null })

  const activeCalendarDate = ref<string>(todayLocalDate())
  const activeCalendarEntryId = ref<string | null>(null)
  const activeJournalId = ref<string | null>(null)
  const creatingCalendarJournal = ref(false)
  const activeClipboardId = ref<string | null>(null)
  const secondarySidebarCollapsed = ref(false)
  const activeSettingsSection = ref<
    'general' | 'shortcuts' | 'appearance' | 'reminders' | 'clipboard' | 'selection' | 'ai' | 'data' | 'about'
  >('general')

  // W04 Batch Todo Preview state
  const batchTodoDraft = ref<BatchTodoDraftState | null>(null)

  // Overlays & panels
  const searchOpen = ref(false)
  const dropOverlayOpen = ref(false)
  const aiPanelOpen = ref(false)
  const aiContext = ref<AiContext | null>(null)
  const archiveTrashMode = ref<'archive' | 'trash'>('archive')

  // Focus trigger counters
  const quickCaptureFocusTick = ref(0)

  // Toasts & Undo stack
  const toasts = ref<ToastItem[]>([])
  const recentUndos = ref<UndoRecord[]>([])
  const toastTimers = new Map<string, ReturnType<typeof setTimeout>>()

  // Computed window mode (W01 / W03 / W04 / W05)
  const windowMode = computed<WindowMode>(() => {
    if (aiPanelOpen.value) return 'W03'
    if (currentPage.value === 'U06' || currentPage.value === 'U12') return 'W04'
    if (currentPage.value === 'U19') return 'W05'
    return 'W01'
  })

  // Never force-resize the window on navigation so user-adjusted window size is always preserved.
  async function syncWindowMode() {
    // Intentionally a no-op to preserve user's manual window dimensions across views.
    void nativeBridge
  }

  function navigateTab(tab: NavTab) {
    creatingCalendarJournal.value = false
    if (activeTab.value !== 'settings') {
      previousTab.value = activeTab.value
    }
    activeTab.value = tab
    secondarySidebarCollapsed.value = false
    switch (tab) {
      case 'home':
        currentPage.value = 'U01'
        quickCaptureFocusTick.value++
        break
      case 'notes':
        currentPage.value = 'U02'
        activeNoteId.value = null
        break
      case 'todos':
        currentPage.value = 'U04'
        activeTaskGroupId.value = null
        activeTaskId.value = null
        break
      case 'reminders':
        currentPage.value = 'U07'
        activeReminderId.value = null
        creatingReminder.value = false
        break
      case 'calendar':
        currentPage.value = 'U10'
        activeCalendarEntryId.value = null
        activeJournalId.value = null
        break
      case 'clipboard':
        currentPage.value = 'U13'
        activeClipboardId.value = null
        break
      case 'settings':
        currentPage.value = 'U19'
        break
    }
  }

  function openCalendarJournalForm() {
    if (activeTab.value !== 'calendar') navigateTab('calendar')
    activeTab.value = 'calendar'
    currentPage.value = 'U10'
    creatingCalendarJournal.value = true
  }

  function closeCalendarJournalForm() {
    creatingCalendarJournal.value = false
  }

  function openCalendarJournal(journalId: string) {
    creatingCalendarJournal.value = false
    activeTab.value = 'calendar'
    activeJournalId.value = journalId
    currentPage.value = 'U10'
  }

  function openNoteEditor(noteId: string) {
    activeTab.value = 'notes'
    activeNoteId.value = noteId
    currentPage.value = 'U02'
    void syncWindowMode()
  }

  function openTaskGroupDetail(groupId: string) {
    activeTab.value = 'todos'
    activeTaskGroupId.value = groupId
    activeTaskId.value = null
    currentPage.value = 'U04'
    void syncWindowMode()
  }

  function openTaskDetail(taskId: string, groupId: string | null = null) {
    activeTab.value = 'todos'
    activeTaskId.value = taskId
    activeTaskGroupId.value = groupId
    currentPage.value = 'U04'
    void syncWindowMode()
  }

  function openBatchTodoPreview(rawText: string, splitResult: SplitResult) {
    batchTodoDraft.value = {
      rawText,
      splitResult,
      returnTab: activeTab.value === 'settings' ? 'todos' : activeTab.value,
    }
    activeTab.value = 'todos'
    currentPage.value = 'U06'
    void syncWindowMode()
  }

  function closeBatchTodoPreview() {
    const ret = batchTodoDraft.value?.returnTab || 'todos'
    batchTodoDraft.value = null
    navigateTab(ret)
  }

  function openReminderForm(opts?: {
    reminderId?: string | null
    content?: string
    targetType?: 'standalone' | 'note' | 'task' | 'calendar'
    targetId?: string | null
  }) {
    activeTab.value = 'reminders'
    activeReminderId.value = opts?.reminderId ?? null
    creatingReminder.value = !opts?.reminderId
    activeReminderDraftText.value = opts?.content ?? ''
    activeReminderTarget.value = {
      targetType: opts?.targetType ?? 'standalone',
      targetId: opts?.targetId ?? null,
    }
    currentPage.value = 'U07'
    void syncWindowMode()
  }

  function openCalendarEntryEditor(entryId: string, localDate?: string) {
    creatingCalendarJournal.value = false
    activeTab.value = 'calendar'
    if (localDate) activeCalendarDate.value = localDate
    activeCalendarEntryId.value = entryId
    currentPage.value = 'U10'
    void syncWindowMode()
  }

  function openCalendarBatch() {
    creatingCalendarJournal.value = false
    activeTab.value = 'calendar'
    currentPage.value = 'U12'
    void syncWindowMode()
  }

  function openClipboardDetail(itemId: string) {
    activeTab.value = 'clipboard'
    activeClipboardId.value = itemId
    currentPage.value = 'U13'
    void syncWindowMode()
  }

  function openSettings(
    section:
      | 'general'
      | 'shortcuts'
      | 'appearance'
      | 'reminders'
      | 'clipboard'
      | 'selection'
      | 'ai'
      | 'data'
      | 'about' = 'general'
  ) {
    if (activeTab.value !== 'settings') {
      previousTab.value = activeTab.value
    }
    activeSettingsSection.value = section
    activeTab.value = 'settings'
    currentPage.value = 'U19'
    void syncWindowMode()
  }

  function closeSettings() {
    navigateTab(previousTab.value || 'home')
  }

  function openArchiveOrTrash(mode: 'archive' | 'trash') {
    archiveTrashMode.value = mode
    currentPage.value = 'U21'
    void syncWindowMode()
  }

  function openAiPanel(context?: AiContext | null) {
    // External selections are not attached to a QuickDesk note. Give each
    // capture its own conversation without treating its ID as an editable source.
    aiContext.value = context?.sourceType === 'selection' && !context.sourceId
      ? { ...context, selectionSessionId: createUuid() }
      : context ?? {
          mode: 'global',
          label: '无上下文',
          text: '',
        }
    aiPanelOpen.value = true
    void syncWindowMode()
  }

  function closeAiPanel() {
    aiPanelOpen.value = false
    void syncWindowMode()
  }

  function showToast(
    message: string,
    options?: {
      variant?: ToastItem['variant']
      action?: ToastItem['action']
      secondaryAction?: ToastItem['secondaryAction']
      duration?: number
    }
  ): string {
    const id = createUuid()
    const duration = options?.duration ?? (options?.action ? 8000 : 3000)
    const item: ToastItem = {
      id,
      message,
      variant: options?.variant ?? 'default',
      action: options?.action,
      secondaryAction: options?.secondaryAction,
      duration,
    }
    // Keep compact stack (max 2 visible in 500x300 window)
    toasts.value = [...toasts.value.slice(-1), item]
    const timer = setTimeout(() => dismissToast(id), duration)
    toastTimers.set(id, timer)
    return id
  }

  function dismissToast(id: string) {
    const timer = toastTimers.get(id)
    if (timer) {
      clearTimeout(timer)
      toastTimers.delete(id)
    }
    toasts.value = toasts.value.filter((t) => t.id !== id)
  }

  function registerUndo(label: string, undoFn: () => Promise<void> | void, toastMessage?: string) {
    const record: UndoRecord = {
      id: createUuid(),
      label,
      createdAt: new Date().toISOString(),
      undo: undoFn,
    }
    recentUndos.value = [record, ...recentUndos.value.slice(0, 9)]

    showToast(toastMessage || label, {
      duration: 8000,
      action: {
        label: '撤销',
        onClick: async () => {
          await executeUndo(record.id)
        },
      },
    })
  }

  async function executeUndo(undoId: string) {
    const idx = recentUndos.value.findIndex((u) => u.id === undoId)
    if (idx === -1) return
    const [record] = recentUndos.value.splice(idx, 1)
    try {
      await record.undo()
      showToast(`已撤销：${record.label}`, { variant: 'info', duration: 2500 })
    } catch {
      showToast('撤销失败', { variant: 'destructive' })
    }
  }

  return {
    activeTab,
    currentPage,
    previousTab,
    windowMode,
    activeNoteId,
    activeTaskGroupId,
    activeTaskId,
    activeReminderId,
    creatingReminder,
    activeReminderDraftText,
    activeReminderTarget,
    activeCalendarDate,
    activeCalendarEntryId,
    activeJournalId,
    creatingCalendarJournal,
    activeClipboardId,
    secondarySidebarCollapsed,
    activeSettingsSection,
    batchTodoDraft,
    searchOpen,
    dropOverlayOpen,
    aiPanelOpen,
    aiContext,
    archiveTrashMode,
    quickCaptureFocusTick,
    toasts,
    recentUndos,
    navigateTab,
    openNoteEditor,
    openTaskGroupDetail,
    openTaskDetail,
    openBatchTodoPreview,
    closeBatchTodoPreview,
    openReminderForm,
    openCalendarEntryEditor,
    openCalendarJournal,
    openCalendarJournalForm,
    closeCalendarJournalForm,
    openCalendarBatch,
    openClipboardDetail,
    openSettings,
    closeSettings,
    openArchiveOrTrash,
    openAiPanel,
    closeAiPanel,
    showToast,
    dismissToast,
    registerUndo,
    executeUndo,
  }
})
