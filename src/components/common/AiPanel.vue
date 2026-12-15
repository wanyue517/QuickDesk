<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  X,
  ArrowUp,
  Square,
  RotateCcw,
  Copy,
  Settings,
  AlertCircle,
  Check,
  Sparkles,
  Bell,
  ListTodo,
  FileText,
  CalendarDays,
  CalendarPlus,
  Trash2,
  Repeat,
  History,
  Eraser,
  Search,
  ChevronLeft,
} from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import {
  buildAiSystemPrompt,
  parseStructuredAiOutput,
  streamAiCompletion,
} from '@/services/aiClient'
import { useImeGuard } from '@/utils/ime'
import { nativeBridge } from '@/services/bridge'
import { resolveService, toAiConfig } from '@/services/serviceProfiles'
import type { ServiceScene } from '@/types/models'
import type {
  AiAction,
  AiSession,
  AiSessionScopeType,
  AiTargetType,
} from '@/types/models'
import { createUuid } from '@/utils/cn'
import {
  enumerateBatchDates,
  formatRelativeTime,
  formatReminderDisplay,
  formatShortMonthDay,
} from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()
const { onCompositionStart, onCompositionEnd, shouldIgnoreKey } = useImeGuard()

const promptInput = ref('')
const promptTextareaRef = ref<HTMLTextAreaElement | null>(null)
const chatScrollRef = ref<HTMLElement | null>(null)
const targetType = ref<AiTargetType>('auto')
const activeAiService = computed(() => {
  const source = appStore.aiContext?.sourceType
  const scene: ServiceScene = targetType.value !== 'auto' ? targetType.value : source === 'selection' ? 'selection' : source === 'note' ? 'note' : source === 'task' ? 'tasks' : source === 'reminder' ? 'reminder' : source === 'journal' ? 'journal' : 'chat'
  return resolveService(dataStore.settings, scene)
})
const streaming = ref(false)
const streamingText = ref('')
const partialInterrupted = ref(false)
const errorMessage = ref<string | null>(null)
const versionConflict = ref(false)
const lastPromptUsed = ref('')
const pendingActions = ref<AiAction[]>([])
const actionSummary = ref('')
let abortController: AbortController | null = null
let requestRevision = 0
let suppressContextWatch = false
const quoteExpanded = ref(false)

// Session & History UI state
const showHistory = ref(false)
const historyQuery = ref('')
const historyFilter = ref<'all' | AiSessionScopeType>('all')
const activeSessionId = ref<string | null>(null)

const targetTypeButtons: Array<{ id: AiTargetType; label: string }> = [
  { id: 'auto', label: '智能' },
  { id: 'note', label: '笔记' },
  { id: 'tasks', label: '待办' },
  { id: 'reminder', label: '提醒' },
  { id: 'journal', label: '周记/月记' },
]

const historyFilterTabs: Array<{ id: 'all' | AiSessionScopeType; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'global', label: '全局' },
  { id: 'selection', label: '划词' },
  { id: 'note', label: '笔记' },
  { id: 'task', label: '待办' },
  { id: 'reminder', label: '提醒' },
  { id: 'journal', label: '周记' },
]

function resolveScopeFromContext(): {
  scopeType: AiSessionScopeType
  targetId: string | null
  title: string
} {
  const ctx = appStore.aiContext
  if (ctx?.sourceType === 'selection' && !ctx.sourceId && ctx.selectionSessionId) {
    return { scopeType: 'selection', targetId: ctx.selectionSessionId, title: ctx.label || '划词对话' }
  }
  if (ctx?.sourceId && ctx.sourceType) {
    if (ctx.sourceType === 'note' || ctx.sourceType === 'selection') {
      const note = dataStore.notes.find((n) => n.id === ctx.sourceId)
      return {
        scopeType: 'note',
        targetId: ctx.sourceId,
        title: note?.title || ctx.label || '笔记对话',
      }
    }
    if (ctx.sourceType === 'task') {
      return { scopeType: 'task', targetId: ctx.sourceId, title: ctx.label || '待办对话' }
    }
    if (ctx.sourceType === 'reminder') {
      return { scopeType: 'reminder', targetId: ctx.sourceId, title: ctx.label || '提醒对话' }
    }
    if (ctx.sourceType === 'journal') {
      return { scopeType: 'journal', targetId: ctx.sourceId, title: ctx.label || '周记对话' }
    }
    if (ctx.sourceType === 'calendar') {
      return { scopeType: 'calendar', targetId: ctx.sourceId, title: ctx.label || '日历对话' }
    }
  }
  return { scopeType: 'global', targetId: null, title: '' }
}

function bindSessionForCurrentContext() {
  const scope = resolveScopeFromContext()
  const session = dataStore.getOrCreateAiSession(scope)
  activeSessionId.value = session.id
  showHistory.value = false
  pendingActions.value = []
  actionSummary.value = ''
  streamingText.value = ''
  errorMessage.value = null
}

const activeSession = computed<AiSession | null>(() => {
  if (!activeSessionId.value) return null
  return dataStore.aiSessions.find((s) => s.id === activeSessionId.value) || null
})

const filteredHistorySessions = computed(() => {
  const q = historyQuery.value.trim().toLowerCase()
  return dataStore.sortedAiSessions.filter((s) => {
    if (s.messages.length === 0) return false
    if (historyFilter.value !== 'all' && s.scopeType !== historyFilter.value) return false
    if (!q) return true
    if (s.title.toLowerCase().includes(q) || s.localDate.includes(q)) return true
    return s.messages.some((m) => m.content.toLowerCase().includes(q))
  })
})

function scopeBadgeLabel(scopeType: AiSessionScopeType): string {
  switch (scopeType) {
    case 'selection':
      return '划词'
    case 'note':
      return '笔记'
    case 'task':
      return '待办'
    case 'reminder':
      return '提醒'
    case 'journal':
      return '周记'
    case 'calendar':
      return '日历'
    default:
      return '全局'
  }
}

function cancelActiveRequest() {
  ++requestRevision
  abortController?.abort()
  abortController = null
  streaming.value = false
  streamingText.value = ''
  partialInterrupted.value = false
  errorMessage.value = null
  lastPromptUsed.value = ''
}

function openHistorySession(session: AiSession) {
  cancelActiveRequest()
  if (activeSessionId.value !== session.id) {
    // A different conversation must not inherit the previous selected text
    // or its write-back target. Sent quotations are preserved in history.
    suppressContextWatch = true
    appStore.aiContext = null
    suppressContextWatch = false
    promptInput.value = ''
    targetType.value = 'auto'
    quoteExpanded.value = false
  }
  activeSessionId.value = session.id
  showHistory.value = false
  pendingActions.value = []
  actionSummary.value = ''
  scrollToBottom()
}

function scrollToBottom() {
  void nextTick(() => {
    const el = chatScrollRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

function resizePromptInput() {
  const el = promptTextareaRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`
}

watch(promptInput, () => {
  void nextTick(resizePromptInput)
})

const hasContext = computed(
  () => Boolean(appStore.aiContext && appStore.aiContext.text.trim().length > 0)
)

const externalSelection = computed(() =>
  appStore.aiContext?.sourceType === 'selection' && !appStore.aiContext.sourceId
)
const canEditNote = computed(() =>
  Boolean(appStore.aiContext?.sourceId &&
    (appStore.aiContext.sourceType === 'note' || appStore.aiContext.sourceType === 'selection'))
)

const promptPlaceholder = computed(() => {
  if (externalSelection.value && targetType.value === 'auto') return '想让 AI 如何处理这段文字？'
  if (targetType.value === 'note') return '输入主题，生成一篇完整笔记…'
  if (targetType.value === 'tasks') return '输入任务描述，拆解为待办事项…'
  if (targetType.value === 'reminder') return '例如：明天早上9点提醒我配置数据库…'
  if (targetType.value === 'journal') return '例如：生成本周周记，每天安排计划…'
  return '输入想法或指令…'
})

watch(
  [() => appStore.aiPanelOpen, () => appStore.aiContext],
  ([open]) => {
    if (suppressContextWatch) return
    cancelActiveRequest()
    quoteExpanded.value = false
    if (open) {
      if (externalSelection.value) {
        promptInput.value = ''
        targetType.value = 'auto'
      }
      bindSessionForCurrentContext()
      scrollToBottom()
      void nextTick(() => {
        resizePromptInput()
        if (externalSelection.value && appStore.aiPanelOpen) promptTextareaRef.value?.focus()
      })
    }
  },
  { immediate: true, flush: 'sync' }
)

onBeforeUnmount(cancelActiveRequest)

function removeContext() {
  appStore.aiContext = {
    mode: 'global',
    label: '',
    text: '',
  }
}

async function sendPrompt(customPrompt?: string) {
  const userInstruction = (customPrompt ?? promptInput.value).trim()
  if (!userInstruction || streaming.value) return

  const service = activeAiService.value
  if (!service) {
    errorMessage.value = '当前场景尚未启用 AI 服务，请前往设置。'
    return
  }

  if (!dataStore.settings.aiPrivacyConsentGiven) {
    dataStore.updateSettings({ aiPrivacyConsentGiven: true })
  }

  // Ensure active session exists
  let session = activeSession.value
  if (!session) {
    bindSessionForCurrentContext()
    session = activeSession.value
  }
  if (!session) return

  lastPromptUsed.value = userInstruction
  if (!customPrompt) promptInput.value = ''
  streamingText.value = ''
  pendingActions.value = []
  actionSummary.value = ''
  errorMessage.value = null
  partialInterrupted.value = false
  versionConflict.value = false
  streaming.value = true

  // Collect recent multi-turn history BEFORE appending new user message
  const priorHistory = session.messages.slice(-10).map((m) => ({
    role: m.role,
    content: m.content,
  }))

  const ctx = appStore.aiContext
  const fullUserPrompt =
    ctx && ctx.text.trim()
      ? `${userInstruction}\n\n---\n引用内容（${ctx.label}）：\n${ctx.text}`
      : userInstruction

  // Preserve the exact external quotation in conversation history after send.
  dataStore.appendAiMessage(session.id, 'user', externalSelection.value ? fullUserPrompt : userInstruction)
  scrollToBottom()

  const revision = ++requestRevision
  const controller = new AbortController()
  abortController = controller

  const res = await streamAiCompletion({
    config: toAiConfig(service),
    systemPrompt: buildAiSystemPrompt(new Date(), hasContext.value, targetType.value),
    userPrompt: fullUserPrompt,
    history: priorHistory,
    signal: controller.signal,
    onChunk: (chunk) => {
      if (revision !== requestRevision) return
      streamingText.value += chunk
      scrollToBottom()
    },
  })

  if (revision !== requestRevision) return
  streaming.value = false
  abortController = null

  const finalReply = (res.text || streamingText.value).trim()
  if (finalReply) {
    const parsed = parseStructuredAiOutput(finalReply)
    if (parsed.kind === 'actions' && parsed.actions?.length) {
      pendingActions.value = parsed.actions.map((a) => ({ ...a }))
      actionSummary.value = parsed.summary || ''
      dataStore.appendAiMessage(
        session.id,
        'assistant',
        parsed.summary || `已生成 ${parsed.actions.length} 项待确认操作`
      )
    } else {
      dataStore.appendAiMessage(session.id, 'assistant', finalReply)
    }
    streamingText.value = ''
    scrollToBottom()
  }

  if (res.error) {
    if (finalReply) partialInterrupted.value = true
    errorMessage.value = res.error
  }
}

function stopStreaming() {
  abortController?.abort()
}

function removePendingAction(id: string) {
  pendingActions.value = pendingActions.value.filter((a) => a.id !== id)
}

function formatWeekdays(days: number[]): string {
  const map: Record<number, string> = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '日' }
  return days.map((d) => `周${map[d] || d}`).join('、')
}

function repeatLabel(r?: string) {
  if (r === 'daily') return '每天重复'
  if (r === 'weekdays') return '工作日重复'
  if (r === 'weekly') return '每周重复'
  return ''
}

function executeAction(action: AiAction): { label: string; undo: () => void } | null {
  if (action.type === 'create_reminder') {
    if (new Date(action.fireAtIso).getTime() <= Date.now()) {
      throw new Error(`提醒「${action.content}」的时间已过去`)
    }
    const created = dataStore.createReminder({
      content: action.content,
      fireAtUtc: action.fireAtIso,
      repeat: action.repeat ?? 'none',
    })
    return {
      label: `提醒（${formatReminderDisplay(created.fireAtUtc)}）`,
      undo: () => dataStore.softDeleteReminder(created.id),
    }
  }

  if (action.type === 'create_tasks') {
    if (action.tasks.length === 1 && !action.groupTitle) {
      const t = dataStore.createTask({
        title: action.tasks[0].title,
        description: action.tasks[0].description,
        dueDate: action.tasks[0].dueDate,
      })
      return {
        label: '1 条待办',
        undo: () => dataStore.permanentlyDeleteTask(t.id),
      }
    }
    const batch = dataStore.createTasksBatch({
      candidates: action.tasks.map((t) => ({
        id: createUuid(),
        title: t.title,
        description: t.description,
        checked: true,
      })),
      createAsGroup: action.tasks.length > 1 || Boolean(action.groupTitle),
      groupTitle: action.groupTitle,
    })
    return {
      label: `${batch.createdTasks.length} 条待办`,
      undo: () => dataStore.undoTaskBatch(batch.batchId, batch.group?.id ?? null),
    }
  }

  if (action.type === 'create_note') {
    const note = dataStore.createNote(action.markdown, action.title)
    appStore.openNoteEditor(note.id)
    return {
      label: `笔记「${note.title}」`,
      undo: () => dataStore.permanentlyDeleteNote(note.id),
    }
  }

  if (action.type === 'create_journal') {
    const journal = dataStore.createCalendarJournal({
      title: action.title,
      kind: action.kind,
      dates: action.days.map((d) => d.localDate),
    })
    for (const src of action.days) {
      if (src.content) {
        const matched = journal.days.find((d) => d.localDate === src.localDate)
        if (matched) {
          dataStore.updateJournalDay(journal.id, matched.id, { content: src.content })
        }
      }
    }
    appStore.openCalendarJournal(journal.id)
    return {
      label: `「${journal.title}」`,
      undo: () => dataStore.softDeleteCalendarJournal(journal.id),
    }
  }

  if (action.type === 'create_calendar_entries') {
    const journal = dataStore.createCalendarJournal({
      title: action.entries[0]?.title || '日历记事',
      kind: 'custom',
      dates: action.entries.map((e) => e.localDate),
    })
    for (const src of action.entries) {
      const matched = journal.days.find((d) => d.localDate === src.localDate)
      if (matched && (src.markdown || src.title)) {
        dataStore.updateJournalDay(journal.id, matched.id, {
          content: src.markdown || src.title,
        })
      }
    }
    appStore.openCalendarJournal(journal.id)
    return {
      label: `「${journal.title}」`,
      undo: () => dataStore.softDeleteCalendarJournal(journal.id),
    }
  }

  if (action.type === 'create_calendar_batch') {
    const { dates } = enumerateBatchDates(action.startDate, action.endDate, action.weekdays)
    const journal = dataStore.createCalendarJournal({
      title: action.titleTemplate || '区间记事',
      kind: dates.length <= 7 ? 'week' : dates.length >= 28 ? 'month' : 'custom',
      dates,
    })
    if (action.markdownTemplate) {
      for (const day of journal.days) {
        dataStore.updateJournalDay(journal.id, day.id, { content: action.markdownTemplate })
      }
    }
    appStore.openCalendarJournal(journal.id)
    return {
      label: `「${journal.title}」`,
      undo: () => dataStore.softDeleteCalendarJournal(journal.id),
    }
  }

  return null
}

function confirmSingleAction(action: AiAction) {
  try {
    const res = executeAction(action)
    if (res) {
      removePendingAction(action.id)
      appStore.registerUndo(`已创建 ${res.label}`, res.undo, `已创建 ${res.label}`)
    }
  } catch (err) {
    appStore.showToast(err instanceof Error ? err.message : '创建失败', { variant: 'destructive' })
  }
}

function confirmAllActions() {
  if (pendingActions.value.length === 0) return
  const labels: string[] = []
  const undos: Array<() => void> = []

  try {
    for (const act of [...pendingActions.value]) {
      const res = executeAction(act)
      if (res) {
        labels.push(res.label)
        undos.push(res.undo)
      }
    }
    pendingActions.value = []
    appStore.registerUndo(
      `已创建 ${labels.join('、')}`,
      () => undos.forEach((u) => u()),
      `已创建：${labels.join('、')}`
    )
  } catch (err) {
    appStore.showToast(err instanceof Error ? err.message : '创建失败', {
      variant: 'destructive',
    })
  }
}

function checkVersionConflict(): boolean {
  const ctx = appStore.aiContext
  if (!ctx?.sourceId || !ctx.sourceVersion) return false
  if (ctx.sourceType === 'note' || ctx.sourceType === 'selection') {
    const note = dataStore.notes.find((n) => n.id === ctx.sourceId)
    if (note && note.version !== ctx.sourceVersion) {
      versionConflict.value = true
      return true
    }
  }
  return false
}

function applyTextResult(
  text: string,
  action: 'replace_selection' | 'replace_all' | 'append' | 'save_new' | 'copy'
) {
  const clean = text.trim()
  if (!clean) return

  if (action === 'copy') {
    void nativeBridge.writeClipboardText(clean)
    appStore.showToast('已复制')
    return
  }

  if (action === 'save_new') {
    const note = dataStore.createNote(clean)
    appStore.registerUndo('已另存笔记', () => dataStore.permanentlyDeleteNote(note.id), '已另存为新笔记')
    return
  }

  const ctx = appStore.aiContext
  if (!ctx?.sourceId) {
    const note = dataStore.createNote(clean)
    appStore.showToast('已另存为新笔记')
    appStore.openNoteEditor(note.id)
    return
  }

  if (checkVersionConflict()) {
    appStore.showToast('原文已更新，建议另存为新笔记', { variant: 'warning' })
    return
  }

  if (ctx.sourceType === 'note' || ctx.sourceType === 'selection') {
    const note = dataStore.notes.find((n) => n.id === ctx.sourceId)
    if (!note) return
    const prevMd = note.markdown
    let nextMd = prevMd
    if (action === 'replace_selection' && ctx.selectionStart !== undefined && ctx.selectionEnd !== undefined) {
      nextMd = `${prevMd.slice(0, ctx.selectionStart)}${clean}${prevMd.slice(ctx.selectionEnd)}`
    } else if (action === 'replace_all') {
      nextMd = clean
    } else if (action === 'append') {
      nextMd = `${prevMd}\n\n${clean}`
    }
    dataStore.updateNote(note.id, { markdown: nextMd })
    appStore.registerUndo('已应用修改', () => { dataStore.updateNote(note.id, { markdown: prevMd }) }, '已应用修改')
  }
}

const moreApplyActions = computed<DropdownActionItem[]>(() => {
  const items: DropdownActionItem[] = []
  if (hasContext.value && canEditNote.value) {
    items.push({ id: 'replace_all', label: '替换全文' })
    items.push({ id: 'append', label: '追加到末尾' })
  }
  items.push({ id: 'save_new', label: '另存为笔记' })
  items.push({ id: 'copy', label: '复制结果' })
  return items
})

function onPromptKeydown(e: KeyboardEvent) {
  if (shouldIgnoreKey(e)) return
  if (e.key === 'Enter' && !e.shiftKey && dataStore.settings.aiSendOnEnter) {
    e.preventDefault()
    void sendPrompt()
  }
}
</script>

<template>
  <aside
    aria-label="AI 助手"
    class="w-[var(--app-ai-width)] shrink-0 h-full bg-background border-l border-border flex flex-col p-3.5 min-h-0"
  >
    <!-- Header -->
    <div class="h-8 shrink-0 flex items-center justify-between gap-1.5 mb-2">
      <div class="flex items-center gap-1.5 min-w-0">
        <QdButton
          v-if="showHistory"
          variant="ghost"
          size="icon"
          class="h-7 w-7 -ml-1"
          title="返回对话"
          aria-label="返回对话"
          @click="showHistory = false"
        >
          <ChevronLeft class="w-4 h-4 text-muted-foreground" />
        </QdButton>
        <Sparkles v-else class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
        <span class="text-[15px] font-semibold text-foreground truncate">
          {{ showHistory ? '会话记录' : 'AI 助手' }}
        </span>
      </div>

      <div class="flex items-center gap-0.5 shrink-0">
        <QdButton
          variant="ghost"
          size="icon"
          class="h-7 w-7"
          :class="showHistory ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'"
          title="查看历史会话记录"
          aria-label="会话记录"
          @click="showHistory = !showHistory"
        >
          <History class="w-4 h-4" :stroke-width="1.75" />
        </QdButton>
        <QdButton
          v-if="!showHistory && activeSession && activeSession.messages.length > 0"
          variant="ghost"
          size="icon"
          class="h-7 w-7 text-muted-foreground"
          title="清空当前会话"
          aria-label="清空当前会话"
          @click="dataStore.clearAiSessionMessages(activeSession.id); pendingActions = []"
        >
          <Eraser class="w-4 h-4" :stroke-width="1.75" />
        </QdButton>
        <QdButton variant="ghost" size="icon" class="h-7 w-7" title="关闭" aria-label="关闭" @click="appStore.closeAiPanel()">
          <X class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </div>
    </div>

    <!-- Searchable AI Session History View -->
    <template v-if="showHistory">
      <div class="shrink-0 mb-2 space-y-2">
        <div class="h-8 px-2.5 flex items-center gap-1.5 rounded-[var(--radius)] bg-card border border-input focus-within:border-ring">
          <Search class="w-3.5 h-3.5 text-muted-foreground shrink-0" />
          <input
            v-model="historyQuery"
            type="text"
            placeholder="搜索会话或对话内容…"
            class="flex-1 min-w-0 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground outline-none"
          />
        </div>
        <div class="flex items-center gap-1 flex-wrap">
          <button
            v-for="tab in historyFilterTabs"
            :key="tab.id"
            type="button"
            class="px-2 py-0.5 rounded-[var(--radius)] text-[12px] cursor-pointer transition-colors"
            :class="
              historyFilter === tab.id
                ? 'bg-primary text-primary-foreground font-medium'
                : 'bg-card border border-border text-muted-foreground hover:text-foreground'
            "
            @click="historyFilter = tab.id"
          >
            {{ tab.label }}
          </button>
        </div>
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
        <p
          v-if="filteredHistorySessions.length === 0"
          class="py-8 text-center text-[13px] text-muted-foreground"
        >
          暂无会话记录
        </p>

        <div
          v-for="s in filteredHistorySessions"
          :key="s.id"
          role="button"
          tabindex="0"
          class="group p-2.5 rounded-[var(--radius)] border transition-colors cursor-pointer space-y-1"
          :class="
            s.id === activeSessionId
              ? 'bg-accent/70 border-primary/40'
              : 'bg-card border-border hover:bg-muted/70'
          "
          @click="openHistorySession(s)"
        >
          <div class="flex items-center justify-between gap-1.5">
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="px-1.5 py-0.5 rounded bg-muted text-[11px] font-medium text-primary shrink-0">
                {{ scopeBadgeLabel(s.scopeType) }}
              </span>
              <span class="text-[13px] font-medium text-foreground truncate">{{ s.title }}</span>
            </div>
            <button
              type="button"
              aria-label="删除会话"
              class="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive cursor-pointer shrink-0"
              @click.stop="dataStore.deleteAiSession(s.id)"
            >
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>
          <p class="text-[12px] text-muted-foreground truncate">
            {{ s.messages[s.messages.length - 1]?.content || '' }}
          </p>
          <div class="text-[12px] text-muted-foreground/80 tabular-nums">
            {{ s.messages.length }} 条消息 · {{ formatRelativeTime(s.updatedAt) }}
          </div>
        </div>
      </div>
    </template>

    <!-- Active Chat View -->
    <template v-else>
      <!-- Active Session Banner -->
      <div
        v-if="activeSession"
        class="shrink-0 mb-2 flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-[var(--radius)] bg-card border border-border/80 text-[12px]"
      >
        <div class="flex items-center gap-1.5 min-w-0">
          <span class="px-1.5 py-0.5 rounded bg-accent text-accent-foreground font-medium shrink-0">
            {{ scopeBadgeLabel(activeSession.scopeType) }}
          </span>
          <span class="text-foreground font-medium truncate">{{ activeSession.title }}</span>
        </div>
      </div>

      <!-- Quoted source text is visible even before an AI service is configured. -->
      <div v-if="hasContext && appStore.aiContext" class="shrink-0 mb-2 rounded-[var(--radius)] border border-border bg-card px-2.5 py-2">
        <div class="flex items-center gap-1.5 text-[12px]">
          <FileText class="w-3.5 h-3.5 shrink-0 text-primary" :stroke-width="1.75" />
          <span class="font-medium text-foreground truncate flex-1">{{ externalSelection ? '已引用选中文字' : '引用内容' }}</span>
          <span class="text-muted-foreground tabular-nums shrink-0">{{ appStore.aiContext.text.length }} 字</span>
          <button type="button" title="移除引用" aria-label="移除引用" class="text-muted-foreground hover:text-foreground cursor-pointer shrink-0" @click="removeContext">
            <X class="w-3.5 h-3.5" />
          </button>
        </div>
        <div
          class="mt-1 text-[13px] leading-[19px] text-foreground whitespace-pre-wrap break-words select-text"
          :class="quoteExpanded ? 'max-h-28 overflow-y-auto' : 'line-clamp-2'"
        >{{ appStore.aiContext.text }}</div>
        <button type="button" class="mt-1 text-[12px] text-primary hover:underline cursor-pointer" :aria-expanded="quoteExpanded" @click="quoteExpanded = !quoteExpanded">
          {{ quoteExpanded ? '收起原文' : '展开原文' }}
        </button>
      </div>

      <!-- Unconfigured State -->
      <div
        v-if="!activeAiService"
        class="flex-1 flex flex-col items-center justify-center text-center gap-3 px-4"
      >
        <p class="text-[14px] leading-[22px] text-muted-foreground">
          暂未配置 AI 服务
        </p>
        <QdButton variant="primary" size="md" @click="appStore.openSettings('ai')">
          <Settings class="w-4 h-4" />
          <span>前往设置</span>
        </QdButton>
      </div>

      <template v-else>
        <!-- Multi-Turn Messages + Action Cards -->
        <div ref="chatScrollRef" class="flex-1 min-h-0 overflow-y-auto mb-3 pr-0.5 space-y-2.5">
          <p
            v-if="(!activeSession || activeSession.messages.length === 0) && !streaming && !errorMessage"
            class="text-[14px] leading-[22px] text-muted-foreground py-2"
          >
            {{ externalSelection ? '输入指令处理已引用的文字，例如总结、润色或提取待办。' : '选择下方类型或直接输入内容，即可生成笔记、待办、提醒或周记/月记。' }}
          </p>

          <!-- Persisted Session Messages -->
          <template v-if="activeSession">
            <div
              v-for="msg in activeSession.messages"
              :key="msg.id"
              class="rounded-[var(--radius)] p-2.5 space-y-2"
              :class="
                msg.role === 'user'
                  ? 'bg-accent/65 border border-primary/20'
                  : 'bg-card border border-border shadow-2xs'
              "
            >
              <div class="text-[12px] font-medium" :class="msg.role === 'user' ? 'text-primary' : 'text-muted-foreground'">
                {{ msg.role === 'user' ? '我' : 'AI 助手' }}
              </div>
              <div class="text-[14px] leading-[22px] text-foreground whitespace-pre-wrap break-words select-text">
                {{ msg.content }}
              </div>

              <!-- Quick Apply Actions for Assistant Text Replies -->
              <div
                v-if="msg.role === 'assistant'"
                class="pt-1.5 border-t border-border/60 flex items-center gap-1.5"
              >
                <QdButton
                  v-if="hasContext && canEditNote && appStore.aiContext?.sourceType === 'selection'"
                  variant="secondary"
                  size="sm"
                  @click="applyTextResult(msg.content, 'replace_selection')"
                >
                  替换选区
                </QdButton>
                <QdButton
                  v-else-if="hasContext && canEditNote && appStore.aiContext?.sourceType === 'note'"
                  variant="secondary"
                  size="sm"
                  @click="applyTextResult(msg.content, 'replace_all')"
                >
                  替换全文
                </QdButton>
                <QdDropdown
                  :items="moreApplyActions"
                  align="start"
                  @select="applyTextResult(msg.content, $event as 'replace_all' | 'append' | 'save_new' | 'copy')"
                >
                  <QdButton variant="ghost" size="sm">应用 / 更多</QdButton>
                </QdDropdown>
                <QdButton
                  variant="ghost"
                  size="icon"
                  class="ml-auto h-7 w-7"
                  title="复制"
                  aria-label="复制"
                  @click="applyTextResult(msg.content, 'copy')"
                >
                  <Copy class="w-3.5 h-3.5 text-muted-foreground" />
                </QdButton>
              </div>
            </div>
          </template>

          <!-- Streaming Live Preview -->
          <div
            v-if="streaming"
            class="p-3 rounded-[var(--radius)] bg-card border border-border text-[14px] leading-[22px] text-foreground whitespace-pre-wrap break-words"
          >
            {{ streamingText || '思考中…' }}
          </div>

          <!-- Error Banner -->
          <div
            v-if="errorMessage"
            class="p-3 rounded-[var(--radius)] bg-destructive/10 border border-destructive/30 text-[13px] text-destructive flex items-start justify-between gap-2"
          >
            <div class="flex items-start gap-2">
              <AlertCircle class="w-4 h-4 shrink-0 mt-0.5" />
              <span>{{ errorMessage }}</span>
            </div>
            <button
              v-if="lastPromptUsed"
              type="button"
              class="shrink-0 underline font-medium cursor-pointer"
              @click="sendPrompt(lastPromptUsed)"
            >
              重试
            </button>
          </div>

          <!-- Structured Action Cards -->
          <div v-if="pendingActions.length > 0" class="space-y-2.5">
            <div
              v-for="act in pendingActions"
              :key="act.id"
              class="p-3 bg-card border border-primary/40 rounded-[var(--radius)] shadow-2xs space-y-2.5"
            >
              <div class="flex items-center justify-between gap-1">
                <div class="flex items-center gap-1.5 text-[13px] font-semibold">
                  <template v-if="act.type === 'create_reminder'">
                    <Bell class="w-4 h-4 text-warning" />
                    <span class="text-warning">新建提醒</span>
                  </template>
                  <template v-else-if="act.type === 'create_tasks'">
                    <ListTodo class="w-4 h-4 text-primary" />
                    <span class="text-primary">新建待办（{{ act.tasks.length }} 条）</span>
                  </template>
                  <template v-else-if="act.type === 'create_note'">
                    <FileText class="w-4 h-4 text-primary" />
                    <span class="text-primary">新建笔记</span>
                  </template>
                  <template v-else-if="act.type === 'create_journal'">
                    <CalendarDays class="w-4 h-4 text-info" />
                    <span class="text-info">新建{{ act.kind === 'month' ? '月记' : act.kind === 'week' ? '周记' : '区间记事' }}</span>
                  </template>
                  <template v-else-if="act.type === 'create_calendar_entries' || act.type === 'create_calendar_batch'">
                    <CalendarPlus class="w-4 h-4 text-info" />
                    <span class="text-info">新建日历记事</span>
                  </template>
                </div>
                <button
                  type="button"
                  aria-label="移除"
                  class="text-muted-foreground hover:text-destructive cursor-pointer"
                  @click="removePendingAction(act.id)"
                >
                  <Trash2 class="w-4 h-4" />
                </button>
              </div>

              <div v-if="act.type === 'create_reminder'" class="space-y-1.5 text-[14px]">
                <input
                  v-model="act.content"
                  type="text"
                  class="w-full px-2.5 py-1.5 bg-background border border-input rounded-[var(--radius)] text-foreground text-[14px] outline-none focus:border-ring"
                />
                <div class="flex items-center gap-2 flex-wrap text-[13px] text-muted-foreground tabular-nums">
                  <span>时间：<strong class="text-foreground">{{ formatReminderDisplay(act.fireAtIso) }}</strong></span>
                  <span v-if="repeatLabel(act.repeat)" class="inline-flex items-center gap-1 text-primary">
                    <Repeat class="w-3.5 h-3.5" /> {{ repeatLabel(act.repeat) }}
                  </span>
                </div>
              </div>

              <div v-else-if="act.type === 'create_tasks'" class="space-y-1.5 text-[14px]">
                <div v-if="act.groupTitle" class="text-[13px] text-muted-foreground">
                  分组：{{ act.groupTitle }}
                </div>
                <ul class="space-y-1.5">
                  <li v-for="(t, i) in act.tasks" :key="i" class="flex items-start gap-2">
                    <Check class="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <div class="min-w-0">
                      <div class="text-foreground">{{ t.title }}</div>
                      <div v-if="t.description" class="text-[13px] text-muted-foreground">{{ t.description }}</div>
                    </div>
                  </li>
                </ul>
              </div>

              <div v-else-if="act.type === 'create_note'" class="space-y-1 text-[14px]">
                <div class="font-medium text-foreground">{{ act.title }}</div>
                <div class="text-[13px] text-muted-foreground line-clamp-3 whitespace-pre-wrap">{{ act.markdown }}</div>
              </div>

              <div v-else-if="act.type === 'create_journal'" class="space-y-1.5 text-[14px]">
                <div class="font-medium text-foreground">{{ act.title }}</div>
                <div class="text-[13px] text-muted-foreground tabular-nums">
                  共 {{ act.days.length }} 天（{{ formatShortMonthDay(act.days[0].localDate) }} - {{ formatShortMonthDay(act.days[act.days.length - 1].localDate) }}）
                </div>
              </div>

              <div v-else-if="act.type === 'create_calendar_entries'" class="space-y-1 text-[14px]">
                <div v-for="(e, i) in act.entries" :key="i" class="text-foreground tabular-nums">
                  {{ e.localDate }} · {{ e.title || '每日记事' }}
                </div>
              </div>

              <div v-else-if="act.type === 'create_calendar_batch'" class="space-y-1 text-[14px]">
                <div class="font-medium text-foreground">{{ act.titleTemplate || '日历记事' }}</div>
                <div class="text-[13px] text-muted-foreground tabular-nums">
                  {{ act.startDate }} 至 {{ act.endDate }}（{{ formatWeekdays(act.weekdays) }}）
                </div>
              </div>

              <div class="pt-1 flex justify-end">
                <QdButton variant="secondary" size="sm" @click="confirmSingleAction(act)">
                  单独创建
                </QdButton>
              </div>
            </div>

            <QdButton variant="primary" size="md" class="w-full" @click="confirmAllActions">
              确认创建（{{ pendingActions.length }} 项）
            </QdButton>
          </div>
        </div>

        <!-- Quick Target Type Selector above Input -->
        <div class="shrink-0 mb-2 flex items-center gap-1.5 flex-wrap">
          <button
            v-for="t in targetTypeButtons"
            :key="t.id"
            type="button"
            class="px-2.5 py-1 rounded-[var(--radius)] text-[12px] font-medium whitespace-nowrap transition-colors cursor-pointer"
            :class="
              targetType === t.id
                ? 'bg-primary text-primary-foreground'
                : 'bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-muted'
            "
            @click="targetType = t.id"
          >
            {{ t.label }}
          </button>
        </div>

        <!-- Auto-Extending Prompt Input Box -->
        <div class="shrink-0 bg-card border border-input focus-within:border-ring focus-within:shadow-xs rounded-[var(--radius)] p-2.5 flex items-end gap-2 transition-all">
          <textarea
            ref="promptTextareaRef"
            v-model="promptInput"
            rows="2"
            :placeholder="promptPlaceholder"
            class="flex-1 min-w-0 min-h-[44px] max-h-[180px] overflow-y-auto bg-transparent text-[14px] leading-[22px] text-foreground placeholder:text-muted-foreground outline-none resize-none"
            @compositionstart="onCompositionStart"
            @compositionend="onCompositionEnd"
            @keydown="onPromptKeydown"
          />
          <QdButton
            v-if="streaming"
            variant="destructive"
            size="icon"
            title="停止"
            aria-label="停止"
            @click="stopStreaming"
          >
            <Square class="w-4 h-4" />
          </QdButton>
          <QdButton
            v-else
            variant="primary"
            size="icon"
            title="发送"
            aria-label="发送"
            :disabled="!promptInput.trim()"
            @click="sendPrompt()"
          >
            <ArrowUp class="w-4 h-4" />
          </QdButton>
        </div>
      </template>
    </template>
  </aside>
</template>
