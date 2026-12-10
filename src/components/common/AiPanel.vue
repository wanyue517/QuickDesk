<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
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
import type { AiAction, AiStructuredOutput, AiTargetType } from '@/types/models'
import { createUuid } from '@/utils/cn'
import { enumerateBatchDates, formatReminderDisplay, formatShortMonthDay } from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()
const { onCompositionStart, onCompositionEnd, shouldIgnoreKey } = useImeGuard()

const promptInput = ref('')
const promptTextareaRef = ref<HTMLTextAreaElement | null>(null)
const targetType = ref<AiTargetType>('auto')
const streaming = ref(false)
const outputText = ref('')
const partialInterrupted = ref(false)
const errorMessage = ref<string | null>(null)
const versionConflict = ref(false)
const lastPromptUsed = ref('')
const pendingActions = ref<AiAction[]>([])
const actionSummary = ref('')
let abortController: AbortController | null = null

const targetTypeButtons: Array<{ id: AiTargetType; label: string }> = [
  { id: 'auto', label: '智能' },
  { id: 'note', label: '笔记' },
  { id: 'tasks', label: '待办' },
  { id: 'reminder', label: '提醒' },
  { id: 'journal', label: '周记/月记' },
]

function resizePromptInput() {
  const el = promptTextareaRef.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`
}

watch(promptInput, () => {
  void nextTick(resizePromptInput)
})

const parsedOutput = computed<AiStructuredOutput | null>(() => {
  if (!outputText.value.trim() || streaming.value) return null
  return parseStructuredAiOutput(outputText.value)
})

watch(parsedOutput, (val) => {
  if (val && val.kind === 'actions' && val.actions?.length) {
    pendingActions.value = val.actions.map((a) => ({ ...a }))
    actionSummary.value = val.summary || ''
  } else {
    pendingActions.value = []
    actionSummary.value = ''
  }
})

const hasContext = computed(
  () => Boolean(appStore.aiContext && appStore.aiContext.text.trim().length > 0)
)

const promptPlaceholder = computed(() => {
  if (targetType.value === 'note') return '输入主题，AI 将为你生成一篇完整笔记…'
  if (targetType.value === 'tasks') return '输入任务描述，AI 将拆解为待办事项…'
  if (targetType.value === 'reminder') return '例如：明天早上9点提醒我配置数据库…'
  if (targetType.value === 'journal') return '例如：帮我生成本周周记，每天安排复习计划…'
  return '输入想法或指令，例如：给我生成本周周记…'
})

watch(
  () => appStore.aiPanelOpen,
  async (open) => {
    if (open) {
      dataStore.hasAiKey = await nativeBridge.hasAiApiKey()
      void nextTick(resizePromptInput)
    } else if (abortController) {
      abortController.abort()
    }
  }
)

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

  if (!dataStore.hasAiKey) {
    errorMessage.value = '暂未配置 API Key，请前往设置。'
    return
  }

  if (!dataStore.settings.aiPrivacyConsentGiven) {
    dataStore.updateSettings({ aiPrivacyConsentGiven: true })
  }

  lastPromptUsed.value = userInstruction
  if (!customPrompt) promptInput.value = ''
  outputText.value = ''
  pendingActions.value = []
  actionSummary.value = ''
  errorMessage.value = null
  partialInterrupted.value = false
  versionConflict.value = false
  streaming.value = true

  abortController = new AbortController()

  const ctx = appStore.aiContext
  const fullUserPrompt =
    ctx && ctx.text.trim()
      ? `${userInstruction}\n\n---\n引用内容（${ctx.label}）：\n${ctx.text}`
      : userInstruction

  const res = await streamAiCompletion({
    config: {
      baseUrl: dataStore.settings.aiBaseUrl,
      model: dataStore.settings.aiModel,
      timeoutMs: dataStore.settings.aiTimeoutMs,
    },
    systemPrompt: buildAiSystemPrompt(new Date(), hasContext.value, targetType.value),
    userPrompt: fullUserPrompt,
    signal: abortController.signal,
    onChunk: (chunk) => {
      outputText.value += chunk
    },
  })

  streaming.value = false
  abortController = null
  if (res.error) {
    if (outputText.value.trim()) {
      partialInterrupted.value = true
    }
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
      if (pendingActions.value.length === 0) outputText.value = ''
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
    outputText.value = ''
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
  } else if (ctx.sourceType === 'calendar') {
    const entry = dataStore.calendarEntries.find((c) => c.id === ctx.sourceId)
    if (entry && entry.version !== ctx.sourceVersion) {
      versionConflict.value = true
      return true
    }
  }
  return false
}

function applyTextResult(action: 'replace_selection' | 'replace_all' | 'append' | 'save_new' | 'copy') {
  const text = outputText.value.trim()
  if (!text) return

  if (action === 'copy') {
    void nativeBridge.writeClipboardText(text)
    appStore.showToast('已复制')
    return
  }

  if (action === 'save_new') {
    const note = dataStore.createNote(text)
    appStore.registerUndo('已另存笔记', () => dataStore.permanentlyDeleteNote(note.id), '已另存为新笔记')
    return
  }

  const ctx = appStore.aiContext
  if (!ctx?.sourceId) {
    const note = dataStore.createNote(text)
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
      nextMd = `${prevMd.slice(0, ctx.selectionStart)}${text}${prevMd.slice(ctx.selectionEnd)}`
    } else if (action === 'replace_all') {
      nextMd = text
    } else if (action === 'append') {
      nextMd = `${prevMd}\n\n${text}`
    }
    dataStore.updateNote(note.id, { markdown: nextMd })
    appStore.registerUndo('已应用修改', () => { dataStore.updateNote(note.id, { markdown: prevMd }) }, '已应用修改')
  }
}

const moreApplyActions = computed<DropdownActionItem[]>(() => {
  const items: DropdownActionItem[] = []
  if (hasContext.value) {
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
    <div class="h-8 shrink-0 flex items-center justify-between gap-2 mb-2.5">
      <div class="flex items-center gap-2">
        <Sparkles class="w-4 h-4 text-primary" :stroke-width="1.75" />
        <span class="text-[15px] font-semibold text-foreground">AI 助手</span>
      </div>
      <QdButton variant="ghost" size="icon" title="关闭" aria-label="关闭" @click="appStore.closeAiPanel()">
        <X class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
      </QdButton>
    </div>

    <!-- Context scope chip -->
    <div
      v-if="hasContext"
      class="shrink-0 mb-2.5 flex items-center justify-between gap-1.5 px-3 py-1.5 rounded-[var(--radius)] bg-card border border-border/80 text-[13px] shadow-2xs"
    >
      <span class="text-muted-foreground truncate">
        已引用：<strong class="text-foreground font-medium">{{ appStore.aiContext?.label }}</strong>
      </span>
      <button
        type="button"
        aria-label="取消引用"
        class="text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
        @click="removeContext"
      >
        <X class="w-3.5 h-3.5" />
      </button>
    </div>

    <!-- Unconfigured State -->
    <div
      v-if="!dataStore.hasAiKey"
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

    <!-- Configured AI Workspace -->
    <template v-else>
      <!-- Output / Action Cards -->
      <div class="flex-1 min-h-0 overflow-y-auto mb-3 pr-0.5 space-y-2.5">
        <p
          v-if="!outputText && !streaming && !errorMessage"
          class="text-[14px] leading-[22px] text-muted-foreground py-2"
        >
          选择下方类型或直接输入内容，即可生成笔记、待办、提醒或周记/月记。
        </p>

        <div
          v-if="streaming && !outputText"
          class="p-3 rounded-[var(--radius)] bg-card border border-border text-[14px] text-muted-foreground"
        >
          思考中…
        </div>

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

        <div
          v-if="versionConflict"
          class="p-2.5 rounded-[var(--radius)] bg-warning/10 border border-warning/30 text-[13px] text-warning space-y-1.5"
        >
          <p>原文已更新，建议另存为新笔记或重新生成。</p>
          <div class="flex gap-3">
            <button type="button" class="underline font-medium cursor-pointer" @click="applyTextResult('save_new')">另存为新笔记</button>
            <button type="button" class="underline font-medium cursor-pointer" @click="sendPrompt(lastPromptUsed)">重新生成</button>
          </div>
        </div>

        <!-- Structured Action Cards -->
        <div v-if="pendingActions.length > 0" class="space-y-2.5">
          <div v-if="actionSummary" class="text-[13px] font-medium text-primary px-0.5">
            {{ actionSummary }}
          </div>

          <div
            v-for="act in pendingActions"
            :key="act.id"
            class="p-3 bg-card border border-border rounded-[var(--radius)] shadow-2xs space-y-2.5"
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

            <!-- Details per type -->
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

        <!-- Plain Text Output -->
        <div
          v-else-if="outputText"
          class="p-3 bg-card border border-border rounded-[var(--radius)] space-y-2.5 shadow-2xs"
        >
          <div class="text-[14px] leading-[22px] text-foreground whitespace-pre-wrap break-words select-text">
            {{ outputText }}
          </div>
          <p v-if="partialInterrupted" class="text-[12px] text-warning">
            生成已中断
          </p>

          <div v-if="!streaming" class="pt-2 border-t border-border flex items-center gap-1.5">
            <QdButton
              v-if="hasContext && appStore.aiContext?.sourceType === 'selection'"
              variant="primary"
              size="sm"
              @click="applyTextResult('replace_selection')"
            >
              替换选区
            </QdButton>
            <QdButton
              v-else-if="hasContext"
              variant="primary"
              size="sm"
              @click="applyTextResult('replace_all')"
            >
              替换全文
            </QdButton>
            <QdButton
              v-else
              variant="primary"
              size="sm"
              @click="applyTextResult('save_new')"
            >
              另存为笔记
            </QdButton>

            <QdDropdown :items="moreApplyActions" align="start" @select="applyTextResult($event as 'replace_all' | 'append' | 'save_new' | 'copy')">
              <QdButton variant="secondary" size="sm">更多</QdButton>
            </QdDropdown>

            <QdButton variant="ghost" size="icon" class="ml-auto" title="复制" aria-label="复制" @click="applyTextResult('copy')">
              <Copy class="w-4 h-4 text-muted-foreground" />
            </QdButton>
            <QdButton v-if="lastPromptUsed" variant="ghost" size="icon" title="重新生成" aria-label="重新生成" @click="sendPrompt(lastPromptUsed)">
              <RotateCcw class="w-4 h-4 text-muted-foreground" />
            </QdButton>
          </div>
        </div>
      </div>

      <!-- Quick Target Type Selector right above Input Box -->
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
  </aside>
</template>
