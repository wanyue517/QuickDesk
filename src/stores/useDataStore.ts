import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type {
  AiMessage,
  AiSession,
  AiSessionScopeType,
  AppSettings,
  BackupPayload,
  CalendarBatch,
  CalendarEntry,
  CalendarJournal,
  CalendarJournalDay,
  ClipboardItem,
  Draft,
  Note,
  Reminder,
  ReminderRepeat,
  ReminderTargetType,
  Task,
  TaskCandidate,
  TaskGroup,
} from '@/types/models'
import { createUuid } from '@/utils/cn'
import { extractNoteTitle } from '@/utils/markdown'
import {
  CLIPBOARD_MAX_BYTES,
  computeContentHash,
  detectClipboardFormat,
  enforceClipboardLimits,
  getUtf8ByteLength,
} from '@/utils/clipboardGuard'
import { enumerateBatchDates, todayLocalDate } from '@/utils/dateUtils'
import { nativeBridge } from '@/services/bridge'

const TRASH_RETENTION_DAYS = 30

import { emptyScenes, migrateServiceSettings } from '@/services/serviceProfiles'

export function createDefaultSettings(): AppSettings {
  return {
    launchAtStartup: false,
    windowPosition: 'center',
    defaultView: 'home',
    alwaysOnTop: false,
    autoHideOnBlur: false,
    afterSaveBehavior: 'stay',
    closeToTrayNotified: false,
    firstRunCompleted: false,
    theme: 'light',
    density: 'standard',
    sidebarMode: 'default',
    reminderTonightTime: '20:00',
    reminderTomorrowMorningTime: '09:00',
    reminderNotificationPreview: true,
    notificationPermission: 'unknown',
    clipboardEnabled: false,
    clipboardConsentGiven: false,
    clipboardHistoryLimit: 200,
    clipboardPinnedLimit: 200,
    clipboardAutoClearDays: null,
    clipboardExcludedApps: ['KeePass', '1Password', 'Bitwarden'],
    includeClipboardInGlobalSearch: false,
    serviceConfigVersion: 0,
    serviceProfiles: [],
    serviceScenes: emptyScenes(),
    aiBaseUrl: 'https://api.openai.com/v1',
    aiModel: 'gpt-4o-mini',
    aiTimeoutMs: 30000,
    aiSendOnEnter: true,
    aiPrivacyConsentGiven: false,
    globalSelectionEnabled: true,
    translationProvider: 'builtin',
    translationTargetLang: 'auto',
    customTranslationUrl: '',
    translationProxyUrl: '',
    translationAzureRegion: '',
    shortcuts: [
      {
        id: 'toggle_window',
        label: '呼出 / 隐藏窗口',
        accelerator: 'Alt+Space',
        defaultAccelerator: 'Alt+Space',
        status: 'ok',
      },
      {
        id: 'open_clipboard',
        label: '打开剪贴板历史',
        accelerator: 'Ctrl+Alt+V',
        defaultAccelerator: 'Ctrl+Alt+V',
        status: 'ok',
      },
      {
        id: 'open_ai',
        label: '打开全局 AI 助手',
        accelerator: 'Ctrl+Alt+A',
        defaultAccelerator: 'Ctrl+Alt+A',
        status: 'ok',
      },
    ],
    lastBackupAt: null,
  }
}

interface PersistedState {
  notes: Note[]
  tasks: Task[]
  taskGroups: TaskGroup[]
  reminders: Reminder[]
  calendarEntries: CalendarEntry[]
  calendarBatches: CalendarBatch[]
  calendarJournals: CalendarJournal[]
  aiSessions: AiSession[]
  clipboardItems: ClipboardItem[]
  drafts: Draft[]
  settings: AppSettings
}

export const useDataStore = defineStore('data', () => {
  const initialized = ref(false)
  const loading = ref(false)
  const initError = ref<string | null>(null)
  const hasAiKey = ref(false)

  const notes = ref<Note[]>([])
  const tasks = ref<Task[]>([])
  const taskGroups = ref<TaskGroup[]>([])
  const reminders = ref<Reminder[]>([])
  const calendarEntries = ref<CalendarEntry[]>([])
  const calendarBatches = ref<CalendarBatch[]>([])
  const calendarJournals = ref<CalendarJournal[]>([])
  const aiSessions = ref<AiSession[]>([])
  const clipboardItems = ref<ClipboardItem[]>([])
  const drafts = ref<Draft[]>([])
  const settings = ref<AppSettings>(createDefaultSettings())

  // Tracks self-written clipboard hash to suppress duplicate re-capture (PRD F07)
  let selfWriteHash: string | null = null
  let selfWriteAt = 0

  // Persist debounce
  let saveTimer: ReturnType<typeof setTimeout> | null = null

  function schedulePersist() {
    if (!initialized.value || loading.value || initError.value) return
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      void persistNow().catch((err) => { console.error('QuickDesk state save failed', err) })
    }, 120)
  }

  let persistQueue: Promise<void> = Promise.resolve()

  async function persistNow(): Promise<void> {
    if (!initialized.value || loading.value || initError.value) throw new Error('历史数据尚未成功加载，禁止覆盖保存')
    const payload: PersistedState = {
      notes: notes.value,
      tasks: tasks.value,
      taskGroups: taskGroups.value,
      reminders: reminders.value,
      calendarEntries: calendarEntries.value,
      calendarBatches: calendarBatches.value,
      calendarJournals: calendarJournals.value,
      aiSessions: aiSessions.value,
      clipboardItems: clipboardItems.value,
      drafts: drafts.value,
      settings: settings.value,
    }
    const snapshot = JSON.parse(JSON.stringify(payload)) as PersistedState
    const write = persistQueue.catch(() => {}).then(() => nativeBridge.saveStateBlob('state_v1', snapshot))
    persistQueue = write
    await write
  }

  async function initialize(): Promise<void> {
    if (initialized.value || loading.value) return
    loading.value = true
    initError.value = null
    try {
      const saved = await nativeBridge.loadStateBlob<Partial<PersistedState>>('state_v1')
      if (saved) {
        if (!Array.isArray(saved.notes)) throw new Error('本地数据缺少笔记集合')
        for (const key of ['notes', 'tasks', 'taskGroups', 'reminders', 'calendarEntries', 'calendarBatches', 'calendarJournals', 'aiSessions', 'clipboardItems', 'drafts'] as const) {
          const items = saved[key]
          if (items !== undefined && (!Array.isArray(items) || items.some(item => !item || typeof item.id !== 'string' || !item.id))) throw new Error('本地数据集合无效：' + key)
        }
        notes.value = saved.notes ?? []
        tasks.value = saved.tasks ?? []
        taskGroups.value = saved.taskGroups ?? []
        reminders.value = saved.reminders ?? []
        calendarEntries.value = saved.calendarEntries ?? []
        calendarBatches.value = saved.calendarBatches ?? []
        calendarJournals.value = saved.calendarJournals ?? []
        aiSessions.value = saved.aiSessions ?? []
        clipboardItems.value = saved.clipboardItems ?? []
        drafts.value = saved.drafts ?? []
        settings.value = {
          ...createDefaultSettings(),
          ...(saved.settings ?? {}),
          shortcuts: saved.settings?.shortcuts?.length
            ? saved.settings.shortcuts
            : createDefaultSettings().shortcuts,
        }
      }
      const separateSettings = await nativeBridge.loadStateBlob<Partial<AppSettings>>('settings_v1')
      if (separateSettings) settings.value = { ...settings.value, ...separateSettings }
      settings.value = migrateServiceSettings(settings.value)
      purgeExpiredTrash()
      hasAiKey.value = await nativeBridge.hasAiApiKey()
      applyThemeAndDensity()
      initialized.value = true
    } catch (err) {
      initialized.value = false
      initError.value = err instanceof Error ? err.message : '加载本地数据失败'
    } finally {
      loading.value = false
    }
    if (initialized.value) checkOverdueReminders()
  }

  function applyThemeAndDensity() {
    if (typeof document === 'undefined') return
    const root = document.documentElement
    const mode = settings.value.theme
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches

    if (mode === 'snow' || mode === 'warm' || mode === 'midnight') {
      root.dataset.theme = mode
      root.classList.toggle('dark', mode === 'midnight')
    } else {
      delete root.dataset.theme
      const isDark = mode === 'dark' || (mode === 'system' && prefersDark)
      root.classList.toggle('dark', isDark)
    }
    root.dataset.density = settings.value.density
  }

  function purgeExpiredTrash() {
    const cutoff = Date.now() - TRASH_RETENTION_DAYS * 86_400_000
    const isExpired = (deletedAt: string | null) =>
      deletedAt !== null && new Date(deletedAt).getTime() < cutoff

    notes.value = notes.value.filter((n) => !isExpired(n.deletedAt))
    tasks.value = tasks.value.filter((t) => !isExpired(t.deletedAt))
    taskGroups.value = taskGroups.value.filter((g) => !isExpired(g.deletedAt))
    reminders.value = reminders.value.filter((r) => !isExpired(r.deletedAt))
    calendarEntries.value = calendarEntries.value.filter((c) => !isExpired(c.deletedAt))
  }

  // ==================== NOTES ====================
  const activeNotes = computed(() =>
    notes.value
      .filter((n) => !n.deletedAt && !n.archivedAt)
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return b.updatedAt.localeCompare(a.updatedAt)
      })
  )

  function createNote(markdown: string, explicitTitle = ''): Note {
    const now = new Date().toISOString()
    const note: Note = {
      id: createUuid(),
      title: extractNoteTitle(explicitTitle, markdown),
      markdown,
      pinned: false,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      version: 1,
    }
    notes.value.unshift(note)
    schedulePersist()
    return note
  }

  function updateNote(id: string, patch: Partial<Pick<Note, 'title' | 'markdown' | 'pinned'>>): Note | null {
    const note = notes.value.find((n) => n.id === id)
    if (!note) return null
    if (typeof patch.markdown === 'string') {
      note.markdown = patch.markdown
    }
    if (typeof patch.title === 'string') {
      note.title = extractNoteTitle(patch.title, note.markdown)
    } else if (typeof patch.markdown === 'string') {
      note.title = extractNoteTitle(note.title === '无标题笔记' ? '' : note.title, note.markdown)
    }
    if (typeof patch.pinned === 'boolean') {
      note.pinned = patch.pinned
    }
    note.updatedAt = new Date().toISOString()
    note.version += 1
    schedulePersist()
    return note
  }

  function archiveNote(id: string, archive = true) {
    const note = notes.value.find((n) => n.id === id)
    if (!note) return
    note.archivedAt = archive ? new Date().toISOString() : null
    note.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function softDeleteNote(id: string, cancelLinkedReminders = true): Reminder[] {
    const note = notes.value.find((n) => n.id === id)
    if (!note) return []
    const now = new Date().toISOString()
    note.deletedAt = now
    let cancelled: Reminder[] = []
    if (cancelLinkedReminders) {
      cancelled = cancelRemindersByTarget('note', id)
    }
    schedulePersist()
    return cancelled
  }

  function restoreNote(id: string) {
    const note = notes.value.find((n) => n.id === id)
    if (!note) return
    note.deletedAt = null
    note.updatedAt = new Date().toISOString()
    // PRD U21: restoring record does NOT silently restore outdated reminders
    schedulePersist()
  }

  function permanentlyDeleteNote(id: string) {
    cancelRemindersByTarget('note', id)
    notes.value = notes.value.filter((n) => n.id !== id)
    schedulePersist()
  }

  // ==================== TASKS & GROUPS ====================
  const activeTasks = computed(() =>
    tasks.value
      .filter((t) => !t.deletedAt)
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
        return b.createdAt.localeCompare(a.createdAt)
      })
  )

  const activeTaskGroups = computed(() =>
    taskGroups.value
      .filter((g) => !g.deletedAt && !g.archivedAt)
      .sort((a, b) => a.sortOrder - b.sortOrder)
  )

  function createTask(input: {
    title: string
    description?: string
    groupId?: string | null
    dueDate?: string | null
    batchId?: string | null
  }): Task {
    const now = new Date().toISOString()
    const maxOrder = tasks.value.reduce((m, t) => Math.max(m, t.sortOrder), 0)
    const task: Task = {
      id: createUuid(),
      groupId: input.groupId ?? null,
      title: input.title.trim(),
      description: (input.description ?? '').trim(),
      status: 'pending',
      dueDate: input.dueDate ?? null,
      pinned: false,
      sortOrder: maxOrder + 1,
      batchId: input.batchId ?? null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    tasks.value.unshift(task)
    schedulePersist()
    return task
  }

  function createTaskGroup(title?: string): TaskGroup {
    const now = new Date().toISOString()
    const defaultTitle = `待办清单 ${todayLocalDate()}`
    const maxOrder = taskGroups.value.reduce((m, g) => Math.max(m, g.sortOrder), 0)
    const group: TaskGroup = {
      id: createUuid(),
      title: (title || '').trim() || defaultTitle,
      sortOrder: maxOrder + 1,
      collapsed: false,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    taskGroups.value.unshift(group)
    schedulePersist()
    return group
  }

  function updateTaskGroup(id: string, patch: Partial<Pick<TaskGroup, 'title' | 'collapsed' | 'archivedAt'>>) {
    const group = taskGroups.value.find((g) => g.id === id)
    if (!group) return
    if (typeof patch.title === 'string' && patch.title.trim()) group.title = patch.title.trim()
    if (typeof patch.collapsed === 'boolean') group.collapsed = patch.collapsed
    if (patch.archivedAt !== undefined) group.archivedAt = patch.archivedAt
    group.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function deleteTaskGroup(id: string, deleteTasksToo: boolean): { affectedTaskIds: string[]; cancelledReminders: Reminder[] } {
    const now = new Date().toISOString()
    const group = taskGroups.value.find((g) => g.id === id)
    if (!group) return { affectedTaskIds: [], cancelledReminders: [] }
    group.deletedAt = now
    const groupTasks = tasks.value.filter((t) => t.groupId === id && !t.deletedAt)
    const cancelledReminders: Reminder[] = []

    if (deleteTasksToo) {
      for (const t of groupTasks) {
        t.deletedAt = now
        cancelledReminders.push(...cancelRemindersByTarget('task', t.id))
      }
    } else {
      for (const t of groupTasks) {
        t.groupId = null
        t.updatedAt = now
      }
    }
    schedulePersist()
    return { affectedTaskIds: groupTasks.map((t) => t.id), cancelledReminders }
  }

  function toggleTaskStatus(id: string): { task: Task | null; cancelledReminders: Reminder[] } {
    const task = tasks.value.find((t) => t.id === id)
    if (!task) return { task: null, cancelledReminders: [] }
    const now = new Date().toISOString()
    let cancelledReminders: Reminder[] = []
    if (task.status === 'pending') {
      task.status = 'completed'
      task.completedAt = now
      // PRD F04: completing a task cancels pending linked reminders by default
      cancelledReminders = cancelRemindersByTarget('task', id)
    } else {
      task.status = 'pending'
      task.completedAt = null
      // PRD F04: restoring task does NOT silently restore reminders
    }
    task.updatedAt = now
    schedulePersist()
    return { task, cancelledReminders }
  }

  function updateTask(
    id: string,
    patch: Partial<Pick<Task, 'title' | 'description' | 'groupId' | 'dueDate' | 'pinned' | 'sortOrder'>>
  ) {
    const task = tasks.value.find((t) => t.id === id)
    if (!task) return
    if (typeof patch.title === 'string' && patch.title.trim()) task.title = patch.title.trim()
    if (typeof patch.description === 'string') task.description = patch.description
    if (patch.groupId !== undefined) task.groupId = patch.groupId
    if (patch.dueDate !== undefined) task.dueDate = patch.dueDate
    if (typeof patch.pinned === 'boolean') task.pinned = patch.pinned
    if (typeof patch.sortOrder === 'number') task.sortOrder = patch.sortOrder
    task.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function reorderGroupTasks(groupId: string | null, orderedIds: string[]) {
    orderedIds.forEach((id, idx) => {
      const t = tasks.value.find((item) => item.id === id && item.groupId === groupId)
      if (t) t.sortOrder = idx + 1
    })
    schedulePersist()
  }

  function softDeleteTask(id: string, cancelLinkedReminders = true): Reminder[] {
    const task = tasks.value.find((t) => t.id === id)
    if (!task) return []
    task.deletedAt = new Date().toISOString()
    const cancelled = cancelLinkedReminders ? cancelRemindersByTarget('task', id) : []
    schedulePersist()
    return cancelled
  }

  function restoreTask(id: string) {
    const task = tasks.value.find((t) => t.id === id)
    if (!task) return
    task.deletedAt = null
    task.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function permanentlyDeleteTask(id: string) {
    cancelRemindersByTarget('task', id)
    tasks.value = tasks.value.filter((t) => t.id !== id)
    schedulePersist()
  }

  /**
   * Transactional batch task creation (PRD A11 / U06).
   * Rolls back completely if any item is invalid.
   */
  function createTasksBatch(params: {
    candidates: TaskCandidate[]
    createAsGroup: boolean
    groupTitle?: string
  }): { batchId: string; group: TaskGroup | null; createdTasks: Task[] } {
    const checked = params.candidates.filter((c) => c.checked && c.title.trim().length > 0)
    if (checked.length === 0) {
      throw new Error('没有可创建的待办项')
    }
    if (checked.length > 200) {
      throw new Error('单批最多创建 200 条待办')
    }

    const snapshotTasks = [...tasks.value]
    const snapshotGroups = [...taskGroups.value]
    const batchId = createUuid()

    try {
      const group = params.createAsGroup && checked.length > 1 ? createTaskGroup(params.groupTitle) : null
      const createdTasks: Task[] = []
      const now = new Date().toISOString()
      let order = tasks.value.reduce((m, t) => Math.max(m, t.sortOrder), 0)

      for (const c of checked) {
        order += 1
        const task: Task = {
          id: createUuid(),
          groupId: group ? group.id : null,
          title: c.title.trim(),
          description: c.description.trim(),
          status: 'pending',
          dueDate: null,
          pinned: false,
          sortOrder: order,
          batchId,
          completedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }
        tasks.value.push(task)
        createdTasks.push(task)
      }
      schedulePersist()
      return { batchId, group, createdTasks }
    } catch (err) {
      // Full rollback on failure
      tasks.value = snapshotTasks
      taskGroups.value = snapshotGroups
      throw err
    }
  }

  function undoTaskBatch(batchId: string, groupId: string | null) {
    tasks.value = tasks.value.filter((t) => t.batchId !== batchId)
    if (groupId) {
      const remaining = tasks.value.some((t) => t.groupId === groupId && !t.deletedAt)
      if (!remaining) {
        taskGroups.value = taskGroups.value.filter((g) => g.id !== groupId)
      }
    }
    schedulePersist()
  }

  // ==================== REMINDERS ====================
  const activeReminders = computed(() =>
    reminders.value
      .filter((r) => !r.deletedAt)
      .sort((a, b) => a.fireAtUtc.localeCompare(b.fireAtUtc))
  )

  const dueReminders = computed(() =>
    activeReminders.value.filter((r) => r.status === 'due')
  )

  function createReminder(input: {
    content: string
    fireAtUtc: string
    targetType?: ReminderTargetType
    targetId?: string | null
    repeat?: ReminderRepeat
  }): Reminder {
    const fireDate = new Date(input.fireAtUtc)
    if (Number.isNaN(fireDate.getTime())) {
      throw new Error('提醒时间无效')
    }
    if (fireDate.getTime() <= Date.now()) {
      throw new Error('提醒时间不能早于当前时间')
    }
    const now = new Date().toISOString()
    const reminder: Reminder = {
      id: createUuid(),
      targetType: input.targetType ?? 'standalone',
      targetId: input.targetId ?? null,
      content: input.content.trim(),
      fireAtUtc: fireDate.toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
      status: 'scheduled',
      repeat: input.repeat ?? 'none',
      occurrenceId: createUuid(),
      snoozeCount: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    reminders.value.push(reminder)
    schedulePersist()
    return reminder
  }

  function updateReminder(
    id: string,
    patch: Partial<Pick<Reminder, 'content' | 'fireAtUtc' | 'status' | 'repeat'>>
  ) {
    const r = reminders.value.find((item) => item.id === id)
    if (!r) return
    if (typeof patch.content === 'string') r.content = patch.content.trim()
    if (patch.repeat !== undefined) r.repeat = patch.repeat
    if (typeof patch.fireAtUtc === 'string') {
      const dt = new Date(patch.fireAtUtc)
      if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
        throw new Error('提醒时间必须晚于当前时间')
      }
      r.fireAtUtc = dt.toISOString()
      r.status = 'scheduled'
      r.occurrenceId = createUuid()
    }
    if (patch.status) r.status = patch.status
    r.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function computeNextRepeatTime(currentIso: string, repeat: ReminderRepeat): Date | null {
    if (repeat === 'none') return null
    const base = new Date(currentIso)
    const now = new Date()
    const next = new Date(base.getTime())

    const stepDays = repeat === 'weekly' ? 7 : 1
    do {
      next.setDate(next.getDate() + stepDays)
      if (repeat === 'weekdays') {
        while (next.getDay() === 0 || next.getDay() === 6) {
          next.setDate(next.getDate() + 1)
        }
      }
    } while (next.getTime() <= now.getTime())

    return next
  }

  function snoozeReminder(id: string, minutes = 10) {
    const r = reminders.value.find((item) => item.id === id)
    if (!r) return
    const next = new Date(Date.now() + minutes * 60_000)
    r.fireAtUtc = next.toISOString()
    r.status = 'scheduled'
    r.snoozeCount += 1
    r.occurrenceId = createUuid()
    r.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function markReminderDone(id: string): { nextScheduledIso: string | null } {
    const r = reminders.value.find((item) => item.id === id)
    if (!r) return { nextScheduledIso: null }

    const repeat = r.repeat ?? 'none'
    if (repeat !== 'none') {
      const nextDate = computeNextRepeatTime(r.fireAtUtc, repeat)
      if (nextDate) {
        r.fireAtUtc = nextDate.toISOString()
        r.status = 'scheduled'
        r.snoozeCount = 0
        r.occurrenceId = createUuid()
        r.updatedAt = new Date().toISOString()
        schedulePersist()
        return { nextScheduledIso: r.fireAtUtc }
      }
    }

    r.status = 'done'
    r.updatedAt = new Date().toISOString()
    schedulePersist()
    return { nextScheduledIso: null }
  }

  function cancelReminder(id: string) {
    const r = reminders.value.find((item) => item.id === id)
    if (!r) return
    r.status = 'cancelled'
    r.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function restoreReminderToScheduled(r: Reminder) {
    const found = reminders.value.find((item) => item.id === r.id)
    if (!found) return
    if (new Date(found.fireAtUtc).getTime() > Date.now()) {
      found.status = 'scheduled'
      found.updatedAt = new Date().toISOString()
      schedulePersist()
    }
  }

  function softDeleteReminder(id: string) {
    const r = reminders.value.find((item) => item.id === id)
    if (!r) return
    r.status = 'cancelled'
    r.deletedAt = new Date().toISOString()
    schedulePersist()
  }

  function cancelRemindersByTarget(targetType: ReminderTargetType, targetId: string): Reminder[] {
    const now = new Date().toISOString()
    const affected: Reminder[] = []
    for (const r of reminders.value) {
      if (
        !r.deletedAt &&
        r.targetType === targetType &&
        r.targetId === targetId &&
        (r.status === 'scheduled' || r.status === 'due' || r.status === 'snoozed')
      ) {
        r.status = 'cancelled'
        r.updatedAt = now
        affected.push(r)
      }
    }
    return affected
  }

  /**
   * Check for newly due reminders (idempotent by occurrenceId) & fire native notification.
   */
  function checkOverdueReminders(): Reminder[] {
    if (!initialized.value || loading.value || initError.value) return []
    const nowMs = Date.now()
    const newlyDue: Reminder[] = []
    for (const r of reminders.value) {
      if (r.deletedAt) continue
      if (r.status === 'scheduled' && new Date(r.fireAtUtc).getTime() <= nowMs) {
        r.status = 'due'
        r.updatedAt = new Date().toISOString()
        newlyDue.push(r)
      }
    }
    if (newlyDue.length > 0) {
      schedulePersist()
      const preview = settings.value.reminderNotificationPreview
      if (newlyDue.length === 1) {
        const item = newlyDue[0]
        void nativeBridge.sendSystemNotification(
          'QuickDesk · 提醒',
          preview ? item.content : '您有一条到期提醒，请打开查看'
        )
      } else {
        void nativeBridge.sendSystemNotification(
          'QuickDesk · 提醒汇总',
          `您有 ${newlyDue.length} 条提醒已到期`
        )
      }
    }
    return newlyDue
  }

  function markAllDueRemindersDone() {
    const now = new Date().toISOString()
    for (const r of reminders.value) {
      if (!r.deletedAt && r.status === 'due') {
        r.status = 'done'
        r.updatedAt = now
      }
    }
    schedulePersist()
  }

  // ==================== CALENDAR ====================
  const activeCalendarEntries = computed(() =>
    calendarEntries.value.filter((c) => !c.deletedAt)
  )

  function getCalendarEntriesByDate(localDate: string): CalendarEntry[] {
    return activeCalendarEntries.value
      .filter((c) => c.localDate === localDate)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  function createCalendarEntry(input: {
    localDate: string
    title?: string
    markdown?: string
    batchId?: string | null
  }): CalendarEntry {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.localDate)) {
      throw new Error('日历记事必须包含有效本地日期')
    }
    const now = new Date().toISOString()
    const md = input.markdown ?? ''
    const entry: CalendarEntry = {
      id: createUuid(),
      localDate: input.localDate,
      title: (input.title ?? '').trim(),
      markdown: md,
      batchId: input.batchId ?? null,
      filledStatus: md.trim().length > 0 ? 'filled' : 'empty',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      version: 1,
    }
    calendarEntries.value.push(entry)
    schedulePersist()
    return entry
  }

  function updateCalendarEntry(
    id: string,
    patch: Partial<Pick<CalendarEntry, 'title' | 'markdown' | 'filledStatus'>>
  ) {
    const entry = calendarEntries.value.find((c) => c.id === id)
    if (!entry) return
    if (typeof patch.title === 'string') entry.title = patch.title
    if (typeof patch.markdown === 'string') entry.markdown = patch.markdown
    if (patch.filledStatus) entry.filledStatus = patch.filledStatus
    entry.updatedAt = new Date().toISOString()
    entry.version += 1
    schedulePersist()
  }

  function softDeleteCalendarEntry(id: string) {
    const entry = calendarEntries.value.find((c) => c.id === id)
    if (!entry) return
    entry.deletedAt = new Date().toISOString()
    cancelRemindersByTarget('calendar', id)
    schedulePersist()
  }

  /**
   * Idempotent & transactional calendar batch creation (PRD F06 / A06 / U12).
   */
  function createCalendarBatch(params: {
    startDate: string
    endDate: string
    weekdays: number[]
    titleTemplate: string
    markdownTemplate: string
    skipExistingSameTemplate: boolean
    requestId: string
  }): { batch: CalendarBatch; created: CalendarEntry[]; skippedDates: string[]; deduplicated: boolean } {
    // Idempotency check by requestId
    const existingBatch = calendarBatches.value.find((b) => b.requestId === params.requestId)
    if (existingBatch) {
      const existingEntries = activeCalendarEntries.value.filter((e) => e.batchId === existingBatch.id)
      return { batch: existingBatch, created: existingEntries, skippedDates: [], deduplicated: true }
    }

    const { dates, error } = enumerateBatchDates(params.startDate, params.endDate, params.weekdays)
    if (error || dates.length === 0) {
      throw new Error(error || '无法生成日历批次')
    }

    const snapshotEntries = [...calendarEntries.value]
    const snapshotBatches = [...calendarBatches.value]

    try {
      const now = new Date().toISOString()
      const batch: CalendarBatch = {
        id: createUuid(),
        startDate: params.startDate,
        endDate: params.endDate,
        weekdays: [...params.weekdays],
        titleTemplate: params.titleTemplate.trim(),
        markdownTemplate: params.markdownTemplate,
        requestId: params.requestId,
        createdAt: now,
      }

      const created: CalendarEntry[] = []
      const skippedDates: string[] = []

      for (const localDate of dates) {
        if (params.skipExistingSameTemplate) {
          const dup = activeCalendarEntries.value.some(
            (e) =>
              e.localDate === localDate &&
              e.title.trim() === batch.titleTemplate &&
              (batch.titleTemplate !== '' || e.batchId !== null)
          )
          if (dup) {
            skippedDates.push(localDate)
            continue
          }
        }
        const entry: CalendarEntry = {
          id: createUuid(),
          localDate,
          title: batch.titleTemplate,
          markdown: batch.markdownTemplate,
          batchId: batch.id,
          filledStatus: 'empty',
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
          version: 1,
        }
        calendarEntries.value.push(entry)
        created.push(entry)
      }

      calendarBatches.value.unshift(batch)
      schedulePersist()
      return { batch, created, skippedDates, deduplicated: false }
    } catch (err) {
      calendarEntries.value = snapshotEntries
      calendarBatches.value = snapshotBatches
      throw err
    }
  }

  function createCalendarEntriesFromDates(params: {
    dates: string[]
    titleTemplate: string
    markdownTemplate: string
    skipExistingSameTemplate: boolean
    requestId: string
  }): { batch: CalendarBatch; created: CalendarEntry[]; skippedDates: string[]; deduplicated: boolean } {
    const uniqueDates = Array.from(new Set(params.dates)).sort()
    if (uniqueDates.length === 0) {
      throw new Error('请至少保留一个日期')
    }
    const existingBatch = calendarBatches.value.find((b) => b.requestId === params.requestId)
    if (existingBatch) {
      const existingEntries = activeCalendarEntries.value.filter((e) => e.batchId === existingBatch.id)
      return { batch: existingBatch, created: existingEntries, skippedDates: [], deduplicated: true }
    }

    const snapshotEntries = [...calendarEntries.value]
    const snapshotBatches = [...calendarBatches.value]

    try {
      const now = new Date().toISOString()
      const batch: CalendarBatch = {
        id: createUuid(),
        startDate: uniqueDates[0],
        endDate: uniqueDates[uniqueDates.length - 1],
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        titleTemplate: params.titleTemplate.trim(),
        markdownTemplate: params.markdownTemplate,
        requestId: params.requestId,
        createdAt: now,
      }

      const created: CalendarEntry[] = []
      const skippedDates: string[] = []

      for (const localDate of uniqueDates) {
        if (params.skipExistingSameTemplate) {
          const dup = activeCalendarEntries.value.some(
            (e) =>
              e.localDate === localDate &&
              e.title.trim() === batch.titleTemplate &&
              (batch.titleTemplate !== '' || e.batchId !== null)
          )
          if (dup) {
            skippedDates.push(localDate)
            continue
          }
        }
        const entry: CalendarEntry = {
          id: createUuid(),
          localDate,
          title: batch.titleTemplate,
          markdown: batch.markdownTemplate,
          batchId: batch.id,
          filledStatus: 'empty',
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
          version: 1,
        }
        calendarEntries.value.push(entry)
        created.push(entry)
      }

      calendarBatches.value.unshift(batch)
      schedulePersist()
      return { batch, created, skippedDates, deduplicated: false }
    } catch (err) {
      calendarEntries.value = snapshotEntries
      calendarBatches.value = snapshotBatches
      throw err
    }
  }

  function undoCalendarBatch(batchId: string) {
    calendarEntries.value = calendarEntries.value.filter((e) => e.batchId !== batchId)
    calendarBatches.value = calendarBatches.value.filter((b) => b.id !== batchId)
    schedulePersist()
  }

  // ==================== CALENDAR JOURNALS (Single document per week/month/custom) ====================
  const activeCalendarJournals = computed(() =>
    calendarJournals.value
      .filter((j) => !j.deletedAt)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  )

  function createCalendarJournal(input: {
    title: string
    kind: 'week' | 'month' | 'custom'
    dates: string[]
  }): CalendarJournal {
    const uniqueDates = Array.from(new Set(input.dates)).sort()
    const now = new Date().toISOString()
    const journal: CalendarJournal = {
      id: createUuid(),
      title: input.title.trim() || (input.kind === 'week' ? '周记' : input.kind === 'month' ? '月记' : '区间记事'),
      kind: input.kind,
      days: uniqueDates.map((d) => ({
        id: createUuid(),
        localDate: d,
        content: '',
        completed: false,
      })),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    calendarJournals.value.unshift(journal)
    schedulePersist()
    return journal
  }

  function updateCalendarJournalTitle(journalId: string, title: string) {
    const j = calendarJournals.value.find((item) => item.id === journalId)
    if (!j) return
    j.title = title.trim() || j.title
    j.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function addDayToJournal(journalId: string, localDate: string) {
    const j = calendarJournals.value.find((item) => item.id === journalId)
    if (!j) return
    if (j.days.some((d) => d.localDate === localDate)) return
    j.days.push({
      id: createUuid(),
      localDate,
      content: '',
      completed: false,
    })
    j.days.sort((a, b) => a.localDate.localeCompare(b.localDate))
    j.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function removeDayFromJournal(journalId: string, dayId: string): CalendarJournalDay | null {
    const j = calendarJournals.value.find((item) => item.id === journalId)
    if (!j) return null
    const target = j.days.find((d) => d.id === dayId)
    if (!target) return null
    const snapshot: CalendarJournalDay = { ...target }
    j.days = j.days.filter((d) => d.id !== dayId)
    j.removedDays = [snapshot, ...(j.removedDays || []).filter((d) => d.id !== dayId)].slice(0, 30)
    j.updatedAt = new Date().toISOString()
    schedulePersist()
    return snapshot
  }

  function restoreDayToJournal(journalId: string, dayOrId: string | CalendarJournalDay) {
    const j = calendarJournals.value.find((item) => item.id === journalId)
    if (!j) return
    const targetId = typeof dayOrId === 'string' ? dayOrId : dayOrId.id
    const fromRemoved = (j.removedDays || []).find((d) => d.id === targetId)
    const snapshot: CalendarJournalDay | null = fromRemoved
      ? { ...fromRemoved }
      : typeof dayOrId === 'object'
        ? { ...dayOrId }
        : null
    if (!snapshot) return

    j.removedDays = (j.removedDays || []).filter((d) => d.id !== snapshot.id)
    const existing = j.days.find((d) => d.localDate === snapshot.localDate)
    if (existing) {
      if (!existing.content.trim()) {
        existing.content = snapshot.content
        existing.completed = snapshot.completed
      } else if (snapshot.content.trim()) {
        existing.content = `${existing.content}\n${snapshot.content}`
      }
    } else {
      j.days.push(snapshot)
      j.days.sort((a, b) => a.localDate.localeCompare(b.localDate))
    }
    j.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function clearRemovedDaysFromJournal(journalId: string) {
    const j = calendarJournals.value.find((item) => item.id === journalId)
    if (!j) return
    j.removedDays = []
    j.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function updateJournalDay(
    journalId: string,
    dayId: string,
    patch: Partial<{ content: string; completed: boolean }>
  ) {
    const j = calendarJournals.value.find((item) => item.id === journalId)
    if (!j) return
    const day = j.days.find((d) => d.id === dayId)
    if (!day) return
    if (typeof patch.content === 'string') day.content = patch.content
    if (typeof patch.completed === 'boolean') day.completed = patch.completed
    j.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function softDeleteCalendarJournal(journalId: string) {
    const j = calendarJournals.value.find((item) => item.id === journalId)
    if (!j) return
    j.deletedAt = new Date().toISOString()
    schedulePersist()
  }

  function restoreCalendarJournal(journalId: string) {
    const j = calendarJournals.value.find((item) => item.id === journalId)
    if (!j) return
    j.deletedAt = null
    j.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  // ==================== AI SESSIONS (Per-item + Daily-refreshed Global) ====================
  const sortedAiSessions = computed(() =>
    [...aiSessions.value].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  )

  function getOrCreateAiSession(params: {
    scopeType: AiSessionScopeType
    targetId?: string | null
    title?: string
    now?: Date
  }): AiSession {
    const today = todayLocalDate(params.now)
    const isGlobal = params.scopeType === 'global' || !params.targetId
    const scopeKey = isGlobal ? `global:${today}` : `${params.scopeType}:${params.targetId}`

    const existing = aiSessions.value.find((s) => s.scopeKey === scopeKey)
    if (existing) {
      if (params.title && params.title.trim() && !isGlobal) {
        existing.title = params.title.trim()
      }
      return existing
    }

    const nowIso = (params.now ?? new Date()).toISOString()
    const defaultTitle = isGlobal ? `全局对话 · ${today}` : params.title?.trim() || '会话记录'
    const session: AiSession = {
      id: createUuid(),
      scopeKey,
      scopeType: isGlobal ? 'global' : params.scopeType,
      targetId: isGlobal ? null : (params.targetId ?? null),
      title: defaultTitle,
      localDate: today,
      messages: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    }
    aiSessions.value.unshift(session)
    schedulePersist()
    return session
  }

  function appendAiMessage(sessionId: string, role: 'user' | 'assistant', content: string): AiMessage | null {
    const session = aiSessions.value.find((s) => s.id === sessionId)
    if (!session) return null
    const nowIso = new Date().toISOString()
    const msg: AiMessage = {
      id: createUuid(),
      role,
      content,
      createdAt: nowIso,
    }
    session.messages.push(msg)
    session.updatedAt = nowIso
    schedulePersist()
    return msg
  }

  function clearAiSessionMessages(sessionId: string) {
    const session = aiSessions.value.find((s) => s.id === sessionId)
    if (!session) return
    session.messages = []
    session.updatedAt = new Date().toISOString()
    schedulePersist()
  }

  function deleteAiSession(sessionId: string) {
    aiSessions.value = aiSessions.value.filter((s) => s.id !== sessionId)
    schedulePersist()
  }

  // ==================== CLIPBOARD ====================
  const sortedClipboardItems = computed(() =>
    [...clipboardItems.value].sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
  )

  const normalClipboardCount = computed(() => clipboardItems.value.filter((i) => !i.pinned).length)
  const pinnedClipboardCount = computed(() => clipboardItems.value.filter((i) => i.pinned).length)

  function captureClipboardText(
    content: string,
    sourceHint: string | null = null,
    options?: { bypassEnabledCheck?: boolean }
  ): { status: 'added' | 'updated' | 'skipped_disabled' | 'skipped_empty' | 'skipped_oversize' | 'skipped_self' | 'skipped_excluded'; item?: ClipboardItem } {
    if (!options?.bypassEnabledCheck && !settings.value.clipboardEnabled) {
      return { status: 'skipped_disabled' }
    }
    if (!content || !content.trim()) {
      return { status: 'skipped_empty' }
    }
    if (sourceHint && settings.value.clipboardExcludedApps.some((a) => sourceHint.toLowerCase().includes(a.toLowerCase()))) {
      return { status: 'skipped_excluded' }
    }
    if (getUtf8ByteLength(content) > CLIPBOARD_MAX_BYTES) {
      return { status: 'skipped_oversize' }
    }

    const hash = computeContentHash(content)
    // Suppress self-written echo within 2 seconds
    if (selfWriteHash === hash && Date.now() - selfWriteAt < 2000) {
      return { status: 'skipped_self' }
    }

    const now = new Date().toISOString()
    const existing = clipboardItems.value.find((i) => i.contentHash === hash)
    if (existing) {
      existing.lastUsedAt = now
      clipboardItems.value = enforceClipboardLimits(
        clipboardItems.value,
        settings.value.clipboardHistoryLimit,
        settings.value.clipboardPinnedLimit
      )
      schedulePersist()
      return { status: 'updated', item: existing }
    }

    const item: ClipboardItem = {
      id: createUuid(),
      format: detectClipboardFormat(content),
      content,
      contentHash: hash,
      capturedAt: now,
      lastUsedAt: now,
      pinned: false,
      sourceHint,
    }

    clipboardItems.value = enforceClipboardLimits(
      [item, ...clipboardItems.value],
      settings.value.clipboardHistoryLimit,
      settings.value.clipboardPinnedLimit
    )
    schedulePersist()
    return { status: 'added', item }
  }

  async function copyClipboardItem(id: string): Promise<boolean> {
    const item = clipboardItems.value.find((i) => i.id === id)
    if (!item) return false
    selfWriteHash = item.contentHash
    selfWriteAt = Date.now()
    const ok = await nativeBridge.writeClipboardText(item.content)
    item.lastUsedAt = new Date().toISOString()
    schedulePersist()
    return ok
  }

  function togglePinClipboardItem(id: string): { ok: boolean; error?: string } {
    const item = clipboardItems.value.find((i) => i.id === id)
    if (!item) return { ok: false }
    if (!item.pinned && pinnedClipboardCount.value >= settings.value.clipboardPinnedLimit) {
      return { ok: false, error: `收藏上限为 ${settings.value.clipboardPinnedLimit} 条` }
    }
    item.pinned = !item.pinned
    clipboardItems.value = enforceClipboardLimits(
      clipboardItems.value,
      settings.value.clipboardHistoryLimit,
      settings.value.clipboardPinnedLimit
    )
    schedulePersist()
    return { ok: true }
  }

  function deleteClipboardItem(id: string) {
    clipboardItems.value = clipboardItems.value.filter((i) => i.id !== id)
    schedulePersist()
  }

  function clearClipboardHistory(includePinned: boolean) {
    if (includePinned) {
      clipboardItems.value = []
    } else {
      clipboardItems.value = clipboardItems.value.filter((i) => i.pinned)
    }
    schedulePersist()
  }

  // ==================== DRAFTS ====================
  function getDraft(targetType: Draft['targetType'], targetId: string | null = null): string {
    return drafts.value.find((d) => d.targetType === targetType && d.targetId === targetId)?.content ?? ''
  }

  function setDraft(targetType: Draft['targetType'], content: string, targetId: string | null = null) {
    const existing = drafts.value.find((d) => d.targetType === targetType && d.targetId === targetId)
    const now = new Date().toISOString()
    if (!content) {
      drafts.value = drafts.value.filter((d) => !(d.targetType === targetType && d.targetId === targetId))
    } else if (existing) {
      existing.content = content
      existing.updatedAt = now
    } else {
      drafts.value.push({ id: createUuid(), targetType, targetId, content, updatedAt: now })
    }
    schedulePersist()
  }

  // ==================== SETTINGS & BACKUP ====================
  function updateSettings(patch: Partial<AppSettings>) {
    settings.value = { ...settings.value, ...patch }
    if (patch.clipboardHistoryLimit !== undefined) {
      clipboardItems.value = enforceClipboardLimits(
        clipboardItems.value,
        settings.value.clipboardHistoryLimit,
        settings.value.clipboardPinnedLimit
      )
    }
    applyThemeAndDensity()
    schedulePersist()
  }

  async function saveAiKey(apiKey: string) {
    await nativeBridge.saveAiApiKey(apiKey)
    hasAiKey.value = await nativeBridge.hasAiApiKey()
  }

  function buildBackupPayload(includeClipboard = false): BackupPayload {
    // Strictly exclude any API keys (PRD F10 / A08)
    const safeSettings: Partial<AppSettings> = { ...settings.value }
    const payload: BackupPayload = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      includesClipboard: includeClipboard,
      notes: notes.value,
      tasks: tasks.value,
      taskGroups: taskGroups.value,
      reminders: reminders.value,
      calendarEntries: calendarEntries.value,
      calendarBatches: calendarBatches.value,
      calendarJournals: calendarJournals.value,
      aiSessions: aiSessions.value,
      drafts: drafts.value,
      settings: safeSettings,
    }
    if (includeClipboard) {
      payload.clipboardItems = clipboardItems.value
    }
    settings.value.lastBackupAt = payload.exportedAt
    schedulePersist()
    return payload
  }

  function restoreFromBackup(payload: BackupPayload) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.notes)) {
      throw new Error('备份文件格式无效')
    }
    notes.value = payload.notes ?? []
    tasks.value = payload.tasks ?? []
    taskGroups.value = payload.taskGroups ?? []
    reminders.value = payload.reminders ?? []
    calendarEntries.value = payload.calendarEntries ?? []
    calendarBatches.value = payload.calendarBatches ?? []
    if (Array.isArray(payload.calendarJournals)) calendarJournals.value = payload.calendarJournals
    if (Array.isArray(payload.aiSessions)) aiSessions.value = payload.aiSessions
    if (Array.isArray(payload.drafts)) drafts.value = payload.drafts
    if (payload.includesClipboard && Array.isArray(payload.clipboardItems)) {
      clipboardItems.value = payload.clipboardItems
    }
    if (payload.settings) {
      settings.value = {
        ...createDefaultSettings(),
        ...payload.settings,
      }
      settings.value = migrateServiceSettings(settings.value)
      applyThemeAndDensity()
    }
    schedulePersist()
  }

  // Recovery never overwrites existing records; only restore explicitly confirmed missing IDs.
  async function mergeRecoveredState(payload: Partial<PersistedState>): Promise<number> {
    if (!initialized.value || loading.value || initError.value) throw new Error('本地数据未加载，禁止覆盖')
    if (!payload || !Array.isArray(payload.notes)) throw new Error('恢复数据格式无效')
    const collections = { notes, tasks, taskGroups, reminders, calendarEntries, calendarBatches, calendarJournals, aiSessions, clipboardItems, drafts }
    const changes: Array<() => void> = []
    const rollbacks: Array<() => void> = []
    let count = 0
    function prepare<T extends { id: string }>(target: { value: T[] }, incoming: T[] | undefined) {
      if (incoming === undefined) return
      if (!Array.isArray(incoming) || incoming.some(item => !item || typeof item.id !== 'string' || !item.id)) throw new Error('恢复记录格式无效')
      const previous = target.value
      const ids = new Set(previous.map(item => item.id))
      const missing = incoming.filter(item => {
        if (ids.has(item.id)) return false
        ids.add(item.id)
        return true
      })
      if (missing.length) {
        count += missing.length
        changes.push(() => { target.value = [...previous, ...missing] })
        rollbacks.push(() => { target.value = previous })
      }
    }
    prepare(collections.notes, payload.notes)
    prepare(collections.tasks, payload.tasks)
    prepare(collections.taskGroups, payload.taskGroups)
    prepare(collections.reminders, payload.reminders)
    prepare(collections.calendarEntries, payload.calendarEntries)
    prepare(collections.calendarBatches, payload.calendarBatches)
    prepare(collections.calendarJournals, payload.calendarJournals)
    prepare(collections.aiSessions, payload.aiSessions)
    prepare(collections.clipboardItems, payload.clipboardItems)
    prepare(collections.drafts, payload.drafts)
    if (!count) return 0
    changes.forEach(change => change())
    try { await persistNow() } catch (err) {
      rollbacks.forEach(rollback => rollback())
      throw err
    }
    return count
  }

  // ==================== TRASH & ARCHIVE ====================
  const archivedNotes = computed(() =>
    notes.value.filter((n) => !n.deletedAt && n.archivedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  )

  const trashedItems = computed(() => {
    const items: Array<{
      id: string
      kind: 'note' | 'task' | 'reminder' | 'calendar'
      title: string
      deletedAt: string
    }> = []

    for (const n of notes.value) {
      if (n.deletedAt) items.push({ id: n.id, kind: 'note', title: n.title, deletedAt: n.deletedAt })
    }
    for (const t of tasks.value) {
      if (t.deletedAt) items.push({ id: t.id, kind: 'task', title: t.title, deletedAt: t.deletedAt })
    }
    for (const r of reminders.value) {
      if (r.deletedAt) items.push({ id: r.id, kind: 'reminder', title: r.content, deletedAt: r.deletedAt })
    }
    for (const c of calendarEntries.value) {
      if (c.deletedAt) {
        items.push({
          id: c.id,
          kind: 'calendar',
          title: `${c.localDate} ${c.title || '每日记事'}`,
          deletedAt: c.deletedAt,
        })
      }
    }
    return items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
  })

  function restoreTrashedItem(kind: 'note' | 'task' | 'reminder' | 'calendar', id: string) {
    if (kind === 'note') restoreNote(id)
    else if (kind === 'task') restoreTask(id)
    else if (kind === 'reminder') {
      const r = reminders.value.find((i) => i.id === id)
      if (r) {
        r.deletedAt = null
        // Do not silently reschedule expired reminders
        if (new Date(r.fireAtUtc).getTime() <= Date.now()) {
          r.status = 'cancelled'
        }
        schedulePersist()
      }
    } else if (kind === 'calendar') {
      const c = calendarEntries.value.find((i) => i.id === id)
      if (c) {
        c.deletedAt = null
        schedulePersist()
      }
    }
  }

  function permanentlyDeleteTrashedItem(kind: 'note' | 'task' | 'reminder' | 'calendar', id: string) {
    if (kind === 'note') permanentlyDeleteNote(id)
    else if (kind === 'task') permanentlyDeleteTask(id)
    else if (kind === 'reminder') {
      reminders.value = reminders.value.filter((i) => i.id !== id)
      schedulePersist()
    } else if (kind === 'calendar') {
      cancelRemindersByTarget('calendar', id)
      calendarEntries.value = calendarEntries.value.filter((i) => i.id !== id)
      schedulePersist()
    }
  }

  function emptyTrash() {
    notes.value = notes.value.filter((n) => !n.deletedAt)
    tasks.value = tasks.value.filter((t) => !t.deletedAt)
    taskGroups.value = taskGroups.value.filter((g) => !g.deletedAt)
    reminders.value = reminders.value.filter((r) => !r.deletedAt)
    calendarEntries.value = calendarEntries.value.filter((c) => !c.deletedAt)
    schedulePersist()
  }

  return {
    initialized,
    loading,
    initError,
    hasAiKey,
    notes,
    tasks,
    taskGroups,
    reminders,
    calendarEntries,
    calendarBatches,
    calendarJournals,
    aiSessions,
    clipboardItems,
    drafts,
    settings,
    activeNotes,
    activeTasks,
    activeTaskGroups,
    activeReminders,
    dueReminders,
    activeCalendarEntries,
    activeCalendarJournals,
    sortedAiSessions,
    sortedClipboardItems,
    normalClipboardCount,
    pinnedClipboardCount,
    archivedNotes,
    trashedItems,
    initialize,
    persistNow,
    applyThemeAndDensity,
    createNote,
    updateNote,
    archiveNote,
    softDeleteNote,
    restoreNote,
    permanentlyDeleteNote,
    createTask,
    createTaskGroup,
    updateTaskGroup,
    deleteTaskGroup,
    toggleTaskStatus,
    updateTask,
    reorderGroupTasks,
    softDeleteTask,
    restoreTask,
    permanentlyDeleteTask,
    createTasksBatch,
    undoTaskBatch,
    createReminder,
    updateReminder,
    snoozeReminder,
    markReminderDone,
    cancelReminder,
    restoreReminderToScheduled,
    softDeleteReminder,
    checkOverdueReminders,
    markAllDueRemindersDone,
    getCalendarEntriesByDate,
    createCalendarEntry,
    updateCalendarEntry,
    softDeleteCalendarEntry,
    createCalendarBatch,
    createCalendarEntriesFromDates,
    undoCalendarBatch,
    createCalendarJournal,
    updateCalendarJournalTitle,
    addDayToJournal,
    removeDayFromJournal,
    restoreDayToJournal,
    clearRemovedDaysFromJournal,
    updateJournalDay,
    softDeleteCalendarJournal,
    restoreCalendarJournal,
    getOrCreateAiSession,
    appendAiMessage,
    clearAiSessionMessages,
    deleteAiSession,
    captureClipboardText,
    copyClipboardItem,
    togglePinClipboardItem,
    deleteClipboardItem,
    clearClipboardHistory,
    getDraft,
    setDraft,
    updateSettings,
    saveAiKey,
    buildBackupPayload,
    restoreFromBackup,
    mergeRecoveredState,
    restoreTrashedItem,
    permanentlyDeleteTrashedItem,
    emptyTrash,
  }
})
