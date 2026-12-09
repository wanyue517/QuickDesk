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
} from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { parseStructuredAiOutput, streamAiCompletion } from '@/services/aiClient'
import { useImeGuard } from '@/utils/ime'
import { nativeBridge } from '@/services/bridge'
import type { AiStructuredOutput } from '@/types/models'
import { createUuid } from '@/utils/cn'
import { formatReminderDisplay } from '@/utils/dateUtils'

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
let abortController: AbortController | null = null

const structuredResult = computed<AiStructuredOutput | null>(() => {
  if (!outputText.value.trim() || streaming.value) return null
  return parseStructuredAiOutput(outputText.value)
})

const hasContext = computed(
  () => Boolean(appStore.aiContext && appStore.aiContext.text.trim().length > 0)
)

const quickCommands = computed(() =>
  hasContext.value
    ? [
        { id: 'polish', label: '润色', prompt: '请润色以下内容，使其更清晰简洁，直接输出改写后的正文：' },
        { id: 'condense', label: '精简', prompt: '请精简以下内容，保留关键要点，直接输出精简后的正文：' },
        {
          id: 'extract_tasks',
          label: '提取待办',
          prompt:
            '请从以下内容中提取可执行的待办事项，仅返回 JSON 代码块：{"kind":"tasks","groupTitle":"可选组名","tasks":[{"title":"待办标题","description":"可选说明"}]}',
        },
      ]
    : [
        {
          id: 'daily_plan',
          label: '每日计划',
          prompt:
            '请帮我生成一份简洁的今日工作计划待办清单，仅返回 JSON 代码块：{"kind":"tasks","groupTitle":"今日计划","tasks":[{"title":"...","description":""}]}',
        },
        {
          id: 'extract_tasks',
          label: '生成待办',
          prompt: '请根据我的需求拆解为结构化待办 JSON。',
        },
        {
          id: 'markdown_org',
          label: '整理笔记',
          prompt: '请帮我整理一份结构清晰的 Markdown 笔记模板。',
        },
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
    systemPrompt:
      '你是 QuickDesk 桌面便笺的轻量 AI 助手。回答简洁、准确、不编造事实。如用户要求结构化待办/日历/提醒，请严格按指定 JSON 格式输出。',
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

function applyStructuredResult() {
  const res = structuredResult.value
  if (!res) return

  if (res.kind === 'tasks' && res.tasks?.length) {
    const batch = dataStore.createTasksBatch({
      candidates: res.tasks.map((t) => ({
        id: createUuid(),
        title: t.title,
        description: t.description || '',
        checked: true,
      })),
      createAsGroup: res.tasks.length > 1,
      groupTitle: res.groupTitle,
    })
    appStore.registerUndo(
      `AI 创建 ${batch.createdTasks.length} 条待办`,
      () => dataStore.undoTaskBatch(batch.batchId, batch.group?.id ?? null),
      `已创建 ${batch.createdTasks.length} 条待办`
    )
    outputText.value = ''
    return
  }

  if (res.kind === 'calendar' && res.calendarEntries?.length) {
    const createdIds: string[] = []
    for (const e of res.calendarEntries) {
      const created = dataStore.createCalendarEntry({
        localDate: e.localDate,
        title: e.title,
        markdown: e.markdown || '',
      })
      createdIds.push(created.id)
    }
    appStore.registerUndo(
      `AI 创建 ${createdIds.length} 条日历记事`,
      () => createdIds.forEach((id) => dataStore.softDeleteCalendarEntry(id)),
      `已创建 ${createdIds.length} 条日历记事`
    )
    outputText.value = ''
    return
  }

  if (res.kind === 'reminders' && res.reminders?.length) {
    let createdCount = 0
    for (const r of res.reminders) {
      if (new Date(r.fireAtIso).getTime() > Date.now()) {
        dataStore.createReminder({ content: r.content, fireAtUtc: r.fireAtIso })
        createdCount++
      }
    }
    appStore.showToast(
      createdCount > 0 ? `已创建 ${createdCount} 条提醒` : '提醒时间均已过期，未创建',
      { variant: createdCount > 0 ? 'success' : 'warning' }
    )
    outputText.value = ''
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
        <span class="text-[13px] font-semibold text-foreground">AI 助手</span>
      </div>
      <QdButton variant="ghost" size="icon" class="h-6 w-6" title="关闭 AI 侧栏 (Esc)" aria-label="关闭 AI 侧栏" @click="appStore.closeAiPanel()">
        <X class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
      </QdButton>
    </div>

    <!-- Context scope chip (removable, transparent before send) -->
    <div class="shrink-0 mb-2 flex items-center justify-between gap-1 px-2 py-1 rounded-[var(--radius)] bg-card border border-border text-[11px]">
      <span class="text-muted-foreground truncate">
        发送范围：<strong class="text-foreground font-medium">{{ appStore.aiContext?.label || '无上下文' }}</strong>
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
      class="flex-1 flex flex-col items-center justify-center text-center gap-2 px-3"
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
      <!-- Max 3 Quick Commands -->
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

      <!-- Output / Structured Candidate Preview -->
      <div class="flex-1 min-h-0 overflow-y-auto mb-2 pr-0.5 space-y-2">
        <p
          v-if="!outputText && !streaming && !errorMessage"
          class="text-[12px] leading-[18px] text-muted-foreground py-3"
        >
          输入需求或点击上方快捷指令；生成结果仅在您确认后才会应用或写入。
        </p>

        <!-- Error Banner -->
        <div
          v-if="errorMessage"
          class="p-2 rounded-[var(--radius)] bg-destructive/10 border border-destructive/30 text-[11px] text-destructive flex items-start justify-between gap-1.5"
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

        <!-- Structured Output Candidate List (U18) -->
        <div
          v-if="structuredResult && structuredResult.kind !== 'text'"
          class="p-2 bg-card border border-border rounded-[var(--radius)] space-y-2"
        >
          <div class="text-[11px] font-medium text-primary">
            <template v-if="structuredResult.kind === 'tasks'">
              候选待办（{{ structuredResult.tasks?.length }} 条）
            </template>
            <template v-else-if="structuredResult.kind === 'calendar'">
              候选日历记事（{{ structuredResult.calendarEntries?.length }} 条）
            </template>
            <template v-else-if="structuredResult.kind === 'reminders'">
              候选提醒（{{ structuredResult.reminders?.length }} 条）
            </template>
          </div>

          <ul v-if="structuredResult.kind === 'tasks'" class="space-y-1 text-[12px]">
            <li v-for="(t, i) in structuredResult.tasks" :key="i" class="flex items-start gap-1.5">
              <Check class="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
              <div class="min-w-0">
                <div class="text-foreground">{{ t.title }}</div>
                <div v-if="t.description" class="text-[11px] text-muted-foreground">{{ t.description }}</div>
              </div>
            </li>
          </ul>

          <ul v-else-if="structuredResult.kind === 'calendar'" class="space-y-1 text-[12px]">
            <li v-for="(e, i) in structuredResult.calendarEntries" :key="i" class="text-foreground tabular-nums">
              {{ e.localDate }} · {{ e.title || '每日记事' }}
            </li>
          </ul>

          <ul v-else-if="structuredResult.kind === 'reminders'" class="space-y-1 text-[12px]">
            <li v-for="(r, i) in structuredResult.reminders" :key="i" class="text-foreground tabular-nums">
              {{ r.content }}（{{ formatReminderDisplay(r.fireAtIso) }}）
            </li>
          </ul>

          <QdButton variant="primary" size="sm" class="w-full" @click="applyStructuredResult">
            确认创建
          </QdButton>
        </div>

        <!-- Plain Text / Markdown Document Block -->
        <div
          v-else-if="outputText"
          class="p-2.5 bg-card border border-border rounded-[var(--radius)] space-y-2"
        >
          <div class="text-[12px] leading-[19px] text-foreground whitespace-pre-wrap break-words select-text">
            {{ outputText }}
          </div>
          <p v-if="partialInterrupted" class="text-[11px] text-warning">
            生成未完成（已保留部分输出）
          </p>

          <!-- Apply Actions (U18) -->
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
      <div class="shrink-0 bg-card border border-input focus-within:border-ring rounded-[var(--radius)] p-1.5 flex items-end gap-1.5">
        <textarea
          v-model="promptInput"
          rows="2"
          placeholder="描述你的需求…（Shift+Enter 换行）"
          class="flex-1 min-w-0 max-h-20 bg-transparent text-[12px] leading-[18px] text-foreground placeholder:text-muted-foreground outline-none resize-none"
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
