<script setup lang="ts">
import { computed, ref, watch } from 'vue'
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
import type { AiAction, AiStructuredOutput } from '@/types/models'
import { createUuid } from '@/utils/cn'
import { enumerateBatchDates, formatReminderDisplay } from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()
const { onCompositionStart, onCompositionEnd, shouldIgnoreKey } = useImeGuard()

const promptInput = ref('')
const streaming = ref(false)
const outputText = ref('')
const partialInterrupted = ref(false)
const errorMessage = ref<string | null>(null)
const versionConflict = ref(false)
const lastPromptUsed = ref('')
const pendingActions = ref<AiAction[]>([])
const actionSummary = ref('')
let abortController: AbortController | null = null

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

const quickCommands = computed(() =>
  hasContext.value
    ? [
        { id: 'polish', label: '润色', prompt: '请润色以下内容，使其更清晰简洁，直接输出改写后的正文：' },
        { id: 'condense', label: '精简', prompt: '请精简以下内容，保留关键要点，直接输出精简后的正文：' },
        { id: 'extract_tasks', label: '提取待办', prompt: '请从以下内容中提取可执行的待办事项并按创建待办格式返回。' },
      ]
    : [
        { id: 'remind_demo', label: '创建提醒', prompt: '明天早上9点提醒我检查工作进度' },
        { id: 'daily_plan', label: '生成待办', prompt: '帮我生成今天的 3 条核心工作待办清单' },
        { id: 'week_plan', label: '周日历计划', prompt: '帮我批量创建下周周一到周五的每日工作复盘记事' },
      ]
)

watch(
  () => appStore.aiPanelOpen,
  async (open) => {
    if (open) {
      dataStore.hasAiKey = await nativeBridge.hasAiApiKey()
    } else if (abortController) {
      abortController.abort()
    }
  }
)

function removeContext() {
  appStore.aiContext = {
    mode: 'global',
    label: '无上下文',
    text: '',
  }
}

async function sendPrompt(customPrompt?: string) {
  const userInstruction = (customPrompt ?? promptInput.value).trim()
  if (!userInstruction || streaming.value) return

  if (!dataStore.hasAiKey) {
    errorMessage.value = '尚未配置 API Key，请先前往设置。'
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
      ? `${userInstruction}\n\n---\n当前上下文（${ctx.label}）：\n${ctx.text}`
      : userInstruction

  const res = await streamAiCompletion({
    config: {
      baseUrl: dataStore.settings.aiBaseUrl,
      model: dataStore.settings.aiModel,
      timeoutMs: dataStore.settings.aiTimeoutMs,
    },
    systemPrompt: buildAiSystemPrompt(new Date(), hasContext.value),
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

function executeAction(action: AiAction): { label: string; undo: () => void } | null {
  if (action.type === 'create_reminder') {
    if (new Date(action.fireAtIso).getTime() <= Date.now()) {
      throw new Error(`提醒「${action.content}」的触发时间已过去，请调整指令`)
    }
    const created = dataStore.createReminder({
      content: action.content,
      fireAtUtc: action.fireAtIso,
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

  if (action.type === 'create_calendar_entries') {
    const ids: string[] = []
    for (const e of action.entries) {
      const created = dataStore.createCalendarEntry({
        localDate: e.localDate,
        title: e.title,
        markdown: e.markdown,
      })
      ids.push(created.id)
    }
    if (action.entries.length > 0) {
      appStore.activeCalendarDate = action.entries[0].localDate
    }
    return {
      label: `${ids.length} 条日历记事`,
      undo: () => ids.forEach((id) => dataStore.softDeleteCalendarEntry(id)),
    }
  }

  if (action.type === 'create_calendar_batch') {
    const res = dataStore.createCalendarBatch({
      startDate: action.startDate,
      endDate: action.endDate,
      weekdays: action.weekdays,
      titleTemplate: action.titleTemplate,
      markdownTemplate: action.markdownTemplate,
      skipExistingSameTemplate: true,
      requestId: createUuid(),
    })
    if (res.created.length > 0) {
      appStore.activeCalendarDate = res.created[0].localDate
    }
    return {
      label: `${res.created.length} 条批量日历记事`,
      undo: () => dataStore.undoCalendarBatch(res.batch.id),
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
      appStore.registerUndo(`AI 创建 ${res.label}`, res.undo, `已创建 ${res.label}`)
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
      `AI 批量创建（${labels.join('、')}）`,
      () => undos.forEach((u) => u()),
      `已创建：${labels.join('、')}`
    )
  } catch (err) {
    appStore.showToast(err instanceof Error ? err.message : '部分操作失败，请检查内容', {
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
    appStore.showToast('已复制 AI 结果')
    return
  }

  if (action === 'save_new') {
    const note = dataStore.createNote(text)
    appStore.registerUndo('AI 另存笔记', () => dataStore.permanentlyDeleteNote(note.id), '已另存为新笔记')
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
    appStore.showToast('原记录在生成期间已修改，请选择另存为新笔记或重新生成', { variant: 'warning' })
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
    appStore.registerUndo('应用 AI 修改', () => { dataStore.updateNote(note.id, { markdown: prevMd }) }, '已应用 AI 修改')
  } else if (ctx.sourceType === 'calendar') {
    const entry = dataStore.calendarEntries.find((c) => c.id === ctx.sourceId)
    if (!entry) return
    const prevMd = entry.markdown
    const nextMd = action === 'append' ? `${prevMd}\n\n${text}` : text
    dataStore.updateCalendarEntry(entry.id, { markdown: nextMd })
    appStore.registerUndo('应用 AI 修改', () => dataStore.updateCalendarEntry(entry.id, { markdown: prevMd }), '已应用到日历记事')
  }
}

const moreApplyActions = computed<DropdownActionItem[]>(() => {
  const items: DropdownActionItem[] = []
  if (hasContext.value) {
    items.push({ id: 'replace_all', label: '替换全文' })
    items.push({ id: 'append', label: '追加到末尾' })
  }
  items.push({ id: 'save_new', label: '另存为新笔记' })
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
    aria-label="AI 助手侧栏"
    class="w-[var(--app-ai-width)] shrink-0 h-full bg-background border-l border-border flex flex-col p-3 min-h-0"
  >
    <!-- Header -->
    <div class="h-7 shrink-0 flex items-center justify-between gap-2 mb-2">
      <div class="flex items-center gap-1.5">
        <Sparkles class="w-4 h-4 text-primary" :stroke-width="1.75" />
        <span class="text-[13px] font-semibold text-foreground">AI 智能助手</span>
      </div>
      <QdButton variant="ghost" size="icon" class="h-6 w-6" title="关闭 AI 侧栏 (Esc)" aria-label="关闭 AI 侧栏" @click="appStore.closeAiPanel()">
        <X class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
      </QdButton>
    </div>

    <!-- Context scope chip -->
    <div class="shrink-0 mb-2 flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-[var(--radius)] bg-card border border-border/80 text-[11px] shadow-2xs">
      <span class="text-muted-foreground truncate">
        发送范围：<strong class="text-foreground font-medium">{{ appStore.aiContext?.label || '无上下文（自动识别意图）' }}</strong>
      </span>
      <button
        v-if="hasContext"
        type="button"
        aria-label="移除上下文"
        class="text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
        @click="removeContext"
      >
        <X class="w-3 h-3" />
      </button>
    </div>

    <!-- Unconfigured API State -->
    <div
      v-if="!dataStore.hasAiKey"
      class="flex-1 flex flex-col items-center justify-center text-center gap-2.5 px-3"
    >
      <p class="text-[12px] leading-[18px] text-muted-foreground">
        尚未配置 AI 接口。本地笔记、待办、提醒与剪贴板均可正常离线使用。
      </p>
      <QdButton variant="primary" size="sm" @click="appStore.openSettings('ai')">
        <Settings class="w-3.5 h-3.5" />
        <span>配置 API</span>
      </QdButton>
    </div>

    <!-- Configured AI Workspace -->
    <template v-else>
      <!-- Quick Commands -->
      <div class="shrink-0 mb-2 flex items-center gap-1 flex-wrap">
        <QdButton
          v-for="cmd in quickCommands"
          :key="cmd.id"
          variant="secondary"
          size="sm"
          class="h-6 px-2 text-[11px]"
          :disabled="streaming"
          @click="sendPrompt(cmd.prompt)"
        >
          {{ cmd.label }}
        </QdButton>
      </div>

      <!-- Output / Multi-Action Cards -->
      <div class="flex-1 min-h-0 overflow-y-auto mb-2 pr-0.5 space-y-2">
        <p
          v-if="!outputText && !streaming && !errorMessage"
          class="text-[12px] leading-[19px] text-muted-foreground py-2"
        >
          直接说出想法即可自动识别类型，例如：「明天早上9点提醒我配置数据库」「下周工作日每天写复盘」「帮我建3条发布待办」。
        </p>

        <!-- Streaming indicator -->
        <div
          v-if="streaming && !outputText"
          class="p-2.5 rounded-[var(--radius)] bg-card border border-border text-[12px] text-muted-foreground"
        >
          正在理解你的意图并生成执行方案…
        </div>

        <!-- Error Banner -->
        <div
          v-if="errorMessage"
          class="p-2.5 rounded-[var(--radius)] bg-destructive/10 border border-destructive/30 text-[11px] text-destructive flex items-start justify-between gap-1.5"
        >
          <div class="flex items-start gap-1.5">
            <AlertCircle class="w-3.5 h-3.5 shrink-0 mt-0.5" />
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

        <!-- Version Conflict Banner -->
        <div
          v-if="versionConflict"
          class="p-2 rounded-[var(--radius)] bg-warning/10 border border-warning/30 text-[11px] text-warning space-y-1"
        >
          <p>原记录已被修改，为避免覆盖新编辑，请选择另存为新笔记或重新生成。</p>
          <div class="flex gap-2">
            <button type="button" class="underline font-medium cursor-pointer" @click="applyTextResult('save_new')">另存为新笔记</button>
            <button type="button" class="underline font-medium cursor-pointer" @click="sendPrompt(lastPromptUsed)">重新生成</button>
          </div>
        </div>

        <!-- Structured Multi-Action Execution Cards -->
        <div v-if="pendingActions.length > 0" class="space-y-2">
          <div v-if="actionSummary" class="text-[11px] font-medium text-primary px-0.5">
            {{ actionSummary }}
          </div>

          <div
            v-for="act in pendingActions"
            :key="act.id"
            class="p-2.5 bg-card border border-border rounded-[var(--radius)] shadow-2xs space-y-2"
          >
            <!-- Action Card Header -->
            <div class="flex items-center justify-between gap-1">
              <div class="flex items-center gap-1.5 text-[11px] font-semibold">
                <template v-if="act.type === 'create_reminder'">
                  <Bell class="w-3.5 h-3.5 text-warning" />
                  <span class="text-warning">创建提醒</span>
                </template>
                <template v-else-if="act.type === 'create_tasks'">
                  <ListTodo class="w-3.5 h-3.5 text-primary" />
                  <span class="text-primary">创建待办（{{ act.tasks.length }} 条）</span>
                </template>
                <template v-else-if="act.type === 'create_note'">
                  <FileText class="w-3.5 h-3.5 text-primary" />
                  <span class="text-primary">创建笔记</span>
                </template>
                <template v-else-if="act.type === 'create_calendar_entries'">
                  <CalendarDays class="w-3.5 h-3.5 text-info" />
                  <span class="text-info">创建日历记事（{{ act.entries.length }} 条）</span>
                </template>
                <template v-else-if="act.type === 'create_calendar_batch'">
                  <CalendarPlus class="w-3.5 h-3.5 text-info" />
                  <span class="text-info">批量日历记事</span>
                </template>
              </div>
              <button
                type="button"
                aria-label="移除此操作"
                class="text-muted-foreground hover:text-destructive cursor-pointer"
                @click="removePendingAction(act.id)"
              >
                <Trash2 class="w-3.5 h-3.5" />
              </button>
            </div>

            <!-- Action Details -->
            <div v-if="act.type === 'create_reminder'" class="space-y-1 text-[12px]">
              <input
                v-model="act.content"
                type="text"
                class="w-full px-2 py-1 bg-background border border-input rounded-[var(--radius)] text-foreground text-[12px] outline-none focus:border-ring"
              />
              <div class="text-[11px] text-muted-foreground tabular-nums">
                触发时间：<strong class="text-foreground">{{ formatReminderDisplay(act.fireAtIso) }}</strong>
              </div>
            </div>

            <div v-else-if="act.type === 'create_tasks'" class="space-y-1 text-[12px]">
              <div v-if="act.groupTitle" class="text-[11px] text-muted-foreground">
                分组：{{ act.groupTitle }}
              </div>
              <ul class="space-y-1">
                <li v-for="(t, i) in act.tasks" :key="i" class="flex items-start gap-1.5">
                  <Check class="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
                  <div class="min-w-0">
                    <div class="text-foreground">{{ t.title }}</div>
                    <div v-if="t.description" class="text-[11px] text-muted-foreground">{{ t.description }}</div>
                  </div>
                </li>
              </ul>
            </div>

            <div v-else-if="act.type === 'create_note'" class="space-y-1 text-[12px]">
              <div class="font-medium text-foreground">{{ act.title }}</div>
              <div class="text-[11px] text-muted-foreground line-clamp-3 whitespace-pre-wrap">{{ act.markdown }}</div>
            </div>

            <div v-else-if="act.type === 'create_calendar_entries'" class="space-y-1 text-[12px]">
              <div v-for="(e, i) in act.entries" :key="i" class="text-foreground tabular-nums">
                {{ e.localDate }} · {{ e.title || '每日记事' }}
              </div>
            </div>

            <div v-else-if="act.type === 'create_calendar_batch'" class="space-y-1 text-[12px]">
              <div class="font-medium text-foreground">{{ act.titleTemplate || '批量每日记事' }}</div>
              <div class="text-[11px] text-muted-foreground tabular-nums">
                范围：{{ act.startDate }} 至 {{ act.endDate }}（{{ formatWeekdays(act.weekdays) }}）
              </div>
              <div class="text-[11px] text-primary tabular-nums">
                将生成 {{ enumerateBatchDates(act.startDate, act.endDate, act.weekdays).dates.length }} 条独立记事
              </div>
            </div>

            <div class="pt-1 flex justify-end">
              <QdButton variant="secondary" size="sm" @click="confirmSingleAction(act)">
                单独创建
              </QdButton>
            </div>
          </div>

          <QdButton variant="primary" size="md" class="w-full" @click="confirmAllActions">
            确认并执行（{{ pendingActions.length }} 项）
          </QdButton>
        </div>

        <!-- Plain Text / Markdown Document Block -->
        <div
          v-else-if="outputText"
          class="p-2.5 bg-card border border-border rounded-[var(--radius)] space-y-2 shadow-2xs"
        >
          <div class="text-[12px] leading-[19px] text-foreground whitespace-pre-wrap break-words select-text">
            {{ outputText }}
          </div>
          <p v-if="partialInterrupted" class="text-[11px] text-warning">
            生成未完成（已保留部分输出）
          </p>

          <div v-if="!streaming" class="pt-1.5 border-t border-border flex items-center gap-1.5">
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

            <QdButton variant="ghost" size="icon" class="h-7 w-7 ml-auto" title="复制" aria-label="复制" @click="applyTextResult('copy')">
              <Copy class="w-3.5 h-3.5 text-muted-foreground" />
            </QdButton>
            <QdButton v-if="lastPromptUsed" variant="ghost" size="icon" class="h-7 w-7" title="重新生成" aria-label="重新生成" @click="sendPrompt(lastPromptUsed)">
              <RotateCcw class="w-3.5 h-3.5 text-muted-foreground" />
            </QdButton>
          </div>
        </div>
      </div>

      <!-- Prompt Input Box -->
      <div class="shrink-0 bg-card border border-input focus-within:border-ring focus-within:shadow-xs rounded-[var(--radius)] p-2 flex items-end gap-1.5 transition-all">
        <textarea
          v-model="promptInput"
          rows="2"
          placeholder="例如：明天早上9点提醒我配置数据库…"
          class="flex-1 min-w-0 max-h-24 bg-transparent text-[12px] leading-[18px] text-foreground placeholder:text-muted-foreground outline-none resize-none"
          @compositionstart="onCompositionStart"
          @compositionend="onCompositionEnd"
          @keydown="onPromptKeydown"
        />
        <QdButton
          v-if="streaming"
          variant="destructive"
          size="icon"
          title="停止生成"
          aria-label="停止生成"
          @click="stopStreaming"
        >
          <Square class="w-3.5 h-3.5" />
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
          <ArrowUp class="w-3.5 h-3.5" />
        </QdButton>
      </div>
    </template>
  </aside>
</template>
