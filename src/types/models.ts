export type NavTab =
  | 'home'
  | 'notes'
  | 'todos'
  | 'reminders'
  | 'calendar'
  | 'clipboard'
  | 'settings'

export type WindowMode = 'W01' | 'W03' | 'W04' | 'W05'

export type PageId =
  | 'U01' // Home / Quick capture
  | 'U02' // Notes list
  | 'U03' // Markdown editor
  | 'U04' // Todo list
  | 'U05' // Todo group / task detail
  | 'U06' // Batch todo split preview (W04)
  | 'U07' // Reminders list
  | 'U08' // Create/edit reminder
  | 'U10' // Calendar today / date list
  | 'U11' // Daily calendar entry editor
  | 'U12' // Calendar batch create (W04)
  | 'U13' // Clipboard history
  | 'U14' // Clipboard detail
  | 'U19' // Settings (U19/U20/U21)
  | 'U21' // Archive & Trash

export interface Note {
  id: string
  title: string
  markdown: string
  pinned: boolean
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  version: number
}

export type TaskStatus = 'pending' | 'completed'

export interface Task {
  id: string
  groupId: string | null
  title: string
  description: string
  status: TaskStatus
  dueDate: string | null // local YYYY-MM-DD
  pinned: boolean
  sortOrder: number
  batchId: string | null
  completedAt: string | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface TaskGroup {
  id: string
  title: string
  sortOrder: number
  collapsed: boolean
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export type ReminderTargetType = 'standalone' | 'note' | 'task' | 'calendar'
export type ReminderStatus = 'scheduled' | 'due' | 'snoozed' | 'done' | 'cancelled'
export type ReminderRepeat = 'none' | 'daily' | 'weekdays' | 'weekly'

export interface Reminder {
  id: string
  targetType: ReminderTargetType
  targetId: string | null
  content: string
  fireAtUtc: string // ISO UTC string
  timezone: string
  status: ReminderStatus
  repeat?: ReminderRepeat
  occurrenceId: string
  snoozeCount: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface CalendarJournalDay {
  id: string
  localDate: string // YYYY-MM-DD
  content: string
  completed: boolean
}

export interface CalendarJournal {
  id: string
  title: string
  kind: 'week' | 'month' | 'custom'
  days: CalendarJournalDay[]
  removedDays?: CalendarJournalDay[]
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export type CalendarFilledStatus = 'empty' | 'filled'

export interface CalendarEntry {
  id: string
  localDate: string // YYYY-MM-DD local date
  title: string
  markdown: string
  batchId: string | null
  filledStatus: CalendarFilledStatus
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  version: number
}

export interface CalendarBatch {
  id: string
  startDate: string
  endDate: string
  weekdays: number[] // 1=Mon .. 7=Sun
  titleTemplate: string
  markdownTemplate: string
  requestId: string
  createdAt: string
}

export type ClipboardFormat = 'text' | 'url' | 'code' | 'image' | 'file'

export interface ClipboardItem {
  id: string
  format: ClipboardFormat
  content: string
  contentHash: string
  capturedAt: string
  lastUsedAt: string
  pinned: boolean
  sourceHint: string | null
}

export interface Draft {
  id: string
  targetType: 'quick_note' | 'quick_todo' | 'quick_reminder' | 'note' | 'calendar'
  targetId: string | null
  content: string
  updatedAt: string
}

export interface ShortcutBinding {
  id: 'toggle_window' | 'open_clipboard' | 'open_ai'
  label: string
  accelerator: string
  defaultAccelerator: string
  status: 'ok' | 'conflict' | 'unregistered'
  conflictMessage?: string
}

export type ServiceProvider = 'ai' | 'qwen_mt' | 'azure' | 'deepl' | 'google_cloud' | 'aliyun' | 'baidu' | 'libretranslate' | 'custom'
export type ServiceScene = 'chat' | 'selection' | 'note' | 'tasks' | 'reminder' | 'journal' | 'translation'
export interface ServiceProfile {
  id: string
  name: string
  provider: ServiceProvider
  enabled: boolean
  baseUrl: string
  model: string
  timeoutMs: number
  proxyUrl: string
  region: string
  accessId: string
}
export interface AppSettings {
  // General
  launchAtStartup: boolean
  windowPosition: 'center' | 'last'
  defaultView: 'home' | 'last'
  alwaysOnTop: boolean
  autoHideOnBlur: boolean
  afterSaveBehavior: 'stay' | 'hide'
  closeToTrayNotified: boolean
  firstRunCompleted: boolean

  // Appearance (Preset themes)
  theme: 'light' | 'dark' | 'snow' | 'warm' | 'midnight' | 'system'
  density: 'standard' | 'compact'
  sidebarMode: 'default' | 'pinned' | 'none'

  // Reminders
  reminderTonightTime: string // "20:00"
  reminderTomorrowMorningTime: string // "09:00"
  reminderNotificationPreview: boolean
  notificationPermission: 'granted' | 'denied' | 'unknown'

  // Clipboard
  clipboardEnabled: boolean
  clipboardConsentGiven: boolean
  clipboardHistoryLimit: 100 | 200 | 500
  clipboardPinnedLimit: number
  clipboardAutoClearDays: number | null
  clipboardExcludedApps: string[]
  includeClipboardInGlobalSearch: boolean

  // AI (non-secret metadata only; API key stored in secure store)
  serviceConfigVersion: number
  serviceProfiles: ServiceProfile[]
  serviceScenes: Record<ServiceScene, string>
  aiBaseUrl: string
  aiModel: string
  aiTimeoutMs: number
  aiSendOnEnter: boolean
  aiPrivacyConsentGiven: boolean

  // Global selection toolbar & Translation
  globalSelectionEnabled: boolean
  translationProvider: 'builtin' | 'edge' | 'youdao' | 'mymemory' | 'google' | 'azure' | 'deepl' | 'ai' | 'custom'
  translationTargetLang: 'auto' | 'zh' | 'en'
  customTranslationUrl: string
  translationProxyUrl: string
  translationAzureRegion: string

  // Shortcuts
  shortcuts: ShortcutBinding[]

  // Backup metadata
  lastBackupAt: string | null
}

export interface TaskCandidate {
  id: string
  title: string
  description: string
  checked: boolean
  sourceFragment?: string
}

export interface SplitResult {
  candidates: TaskCandidate[]
  confidence: 'high' | 'medium' | 'low'
  reason: string
  suggestedMode: 'group' | 'single' | 'note'
}

export interface ToastAction {
  label: string
  onClick: () => void | Promise<void>
}

export interface ToastItem {
  id: string
  message: string
  variant: 'default' | 'success' | 'warning' | 'destructive' | 'info'
  action?: ToastAction
  secondaryAction?: ToastAction
  duration: number
}

export interface UndoRecord {
  id: string
  label: string
  createdAt: string
  undo: () => Promise<void> | void
}

export type AiSessionScopeType = 'global' | 'note' | 'task' | 'reminder' | 'calendar' | 'journal' | 'selection'

export interface AiMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
}

export interface AiSession {
  id: string
  scopeKey: string // e.g. "global:2026-12-10" or "note:<id>" or "reminder:<id>"
  scopeType: AiSessionScopeType
  targetId: string | null
  title: string
  localDate: string // YYYY-MM-DD
  messages: AiMessage[]
  createdAt: string
  updatedAt: string
}

export interface AiContext {
  mode: 'context' | 'global'
  selectionSessionId?: string
  sourceType?: 'note' | 'calendar' | 'selection' | 'task' | 'reminder' | 'journal'
  sourceId?: string
  sourceVersion?: number
  label: string
  text: string
  selectionStart?: number
  selectionEnd?: number
}

export type AiTargetType = 'auto' | 'note' | 'tasks' | 'reminder' | 'journal'

export type AiAction =
  | {
      id: string
      type: 'create_reminder'
      content: string
      fireAtIso: string
      repeat?: ReminderRepeat
    }
  | {
      id: string
      type: 'create_tasks'
      groupTitle?: string
      tasks: Array<{ title: string; description: string; dueDate: string | null }>
    }
  | {
      id: string
      type: 'create_note'
      title: string
      markdown: string
    }
  | {
      id: string
      type: 'create_journal'
      kind: 'week' | 'month' | 'custom'
      title: string
      days: Array<{ localDate: string; content: string }>
    }
  | {
      id: string
      type: 'create_calendar_entries'
      entries: Array<{ localDate: string; title: string; markdown: string }>
    }
  | {
      id: string
      type: 'create_calendar_batch'
      startDate: string
      endDate: string
      weekdays: number[]
      titleTemplate: string
      markdownTemplate: string
    }

export interface AiStructuredOutput {
  kind: 'text' | 'actions'
  summary?: string
  text?: string
  actions?: AiAction[]
}

export interface BackupPayload {
  schemaVersion: number
  exportedAt: string
  includesClipboard: boolean
  notes: Note[]
  tasks: Task[]
  taskGroups: TaskGroup[]
  reminders: Reminder[]
  calendarEntries: CalendarEntry[]
  calendarBatches: CalendarBatch[]
  calendarJournals?: CalendarJournal[]
  aiSessions?: AiSession[]
  drafts?: Draft[]
  clipboardItems?: ClipboardItem[]
  settings: Partial<AppSettings>
}
