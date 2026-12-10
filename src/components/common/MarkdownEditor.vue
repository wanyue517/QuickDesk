<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  Heading,
  Bold,
  Italic,
  List,
  CheckSquare,
  Link2,
  Code,
  MoreHorizontal,
  FileCode2,
  Eye,
  Copy,
  ListTodo,
  Bell,
  Sparkles,
  Languages,
} from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { renderMarkdownToSafeHtml, toggleMarkdownTaskLine } from '@/utils/markdown'
import { useImeGuard } from '@/utils/ime'
import { nativeBridge } from '@/services/bridge'
import { translateText } from '@/services/translator'
import { useDataStore } from '@/stores/useDataStore'

const props = withDefaults(
  defineProps<{
    modelValue: string
    title?: string
    showTitleInput?: boolean
    placeholder?: string
    saveStatus?: 'idle' | 'saving' | 'saved' | 'error'
    saveErrorMessage?: string | null
    sourceType?: 'note' | 'calendar'
    sourceId?: string
    sourceVersion?: number
  }>(),
  {
    title: '',
    showTitleInput: true,
    placeholder: '开始输入 Markdown 正文…',
    saveStatus: 'saved',
    saveErrorMessage: null,
    sourceType: 'note',
    sourceId: undefined,
    sourceVersion: 1,
  }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:title': [value: string]
  submit: []
  retrySave: []
  convertToTodo: [selectedText: string]
  createReminder: [selectedText: string]
  openAi: [payload: { text: string; isSelection: boolean; selectionStart: number; selectionEnd: number }]
}>()

const { onCompositionStart, onCompositionEnd, shouldIgnoreKey } = useImeGuard()
const dataStore = useDataStore()

// Default visual WYSIWYG-like split/preview toggle; editing happens in lossless Markdown engine
const mode = ref<'visual' | 'source'>('visual')
const visualEditing = ref(true)
const textareaRef = ref<HTMLTextAreaElement | null>(null)

// Selection floating bar state
const selectedText = ref('')
const selectionRange = ref<{ start: number; end: number }>({ start: 0, end: 0 })
const inlineTranslation = ref<string | null>(null)
const inlineTranslating = ref(false)

async function translateSelectionInline() {
  if (!selectedText.value || inlineTranslating.value) return
  inlineTranslating.value = true
  inlineTranslation.value = '翻译中…'
  const res = await translateText(selectedText.value, {
    provider: dataStore.settings.translationProvider,
    targetLang: dataStore.settings.translationTargetLang,
    customUrl: dataStore.settings.customTranslationUrl,
    aiConfig: {
      baseUrl: dataStore.settings.aiBaseUrl,
      model: dataStore.settings.aiModel,
      timeoutMs: dataStore.settings.aiTimeoutMs,
    },
  })
  inlineTranslating.value = false
  inlineTranslation.value = res.ok ? res.translatedText : res.error || '翻译失败'
}

// Undo / Redo local stack for lossless toolbar operations
const history = ref<string[]>([props.modelValue])
const historyIndex = ref(0)

watch(
  () => props.modelValue,
  (val) => {
    if (history.value[historyIndex.value] !== val) {
      history.value = [...history.value.slice(0, historyIndex.value + 1), val].slice(-50)
      historyIndex.value = history.value.length - 1
    }
  }
)

const charCount = computed(() => props.modelValue.replace(/\s/g, '').length)
const renderedHtml = computed(() => renderMarkdownToSafeHtml(props.modelValue))

const moreToolbarItems: DropdownActionItem[] = [
  { id: 'h1', label: '一级标题 (H1)' },
  { id: 'h2', label: '二级标题 (H2)' },
  { id: 'h3', label: '三级标题 (H3)' },
  { id: 'strike', label: '删除线', dividerBefore: true },
  { id: 'quote', label: '引用块' },
  { id: 'ol', label: '有序列表' },
  { id: 'codeblock', label: '代码块' },
  { id: 'hr', label: '分隔线' },
  { id: 'undo', label: '撤销', shortcut: 'Ctrl+Z', dividerBefore: true },
  { id: 'redo', label: '重做', shortcut: 'Ctrl+Y' },
  { id: 'copy_md', label: '复制 Markdown', dividerBefore: true },
]

function updateSelection() {
  const el = textareaRef.value
  if (!el) return
  const start = el.selectionStart ?? 0
  const end = el.selectionEnd ?? 0
  selectionRange.value = { start, end }
  selectedText.value = start !== end ? props.modelValue.slice(start, end) : ''
}

function wrapSelection(prefix: string, suffix = prefix, placeholder = '文本') {
  const el = textareaRef.value
  const val = props.modelValue
  const start = el?.selectionStart ?? val.length
  const end = el?.selectionEnd ?? val.length
  const selected = val.slice(start, end) || placeholder
  const next = `${val.slice(0, start)}${prefix}${selected}${suffix}${val.slice(end)}`
  emit('update:modelValue', next)
  void nextTick(() => {
    if (!el) return
    el.focus()
    el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length)
    updateSelection()
  })
}

function insertLinePrefix(prefix: string) {
  const el = textareaRef.value
  const val = props.modelValue
  const start = el?.selectionStart ?? val.length
  const lineStart = val.lastIndexOf('\n', start - 1) + 1
  const next = `${val.slice(0, lineStart)}${prefix}${val.slice(lineStart)}`
  emit('update:modelValue', next)
  void nextTick(() => {
    if (!el) return
    el.focus()
    el.setSelectionRange(start + prefix.length, start + prefix.length)
  })
}

function handleMoreAction(id: string) {
  switch (id) {
    case 'h1':
      insertLinePrefix('# ')
      break
    case 'h2':
      insertLinePrefix('## ')
      break
    case 'h3':
      insertLinePrefix('### ')
      break
    case 'strike':
      wrapSelection('~~')
      break
    case 'quote':
      insertLinePrefix('> ')
      break
    case 'ol':
      insertLinePrefix('1. ')
      break
    case 'codeblock':
      wrapSelection('\n```\n', '\n```\n', '代码内容')
      break
    case 'hr':
      emit('update:modelValue', `${props.modelValue}\n\n---\n`)
      break
    case 'undo':
      if (historyIndex.value > 0) {
        historyIndex.value -= 1
        emit('update:modelValue', history.value[historyIndex.value])
      }
      break
    case 'redo':
      if (historyIndex.value < history.value.length - 1) {
        historyIndex.value += 1
        emit('update:modelValue', history.value[historyIndex.value])
      }
      break
    case 'copy_md':
      void nativeBridge.writeClipboardText(props.modelValue)
      break
  }
}

function onTextareaKeydown(e: KeyboardEvent) {
  if (shouldIgnoreKey(e)) return
  if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
    e.preventDefault()
    emit('submit')
  }
}

function onPreviewClick(e: MouseEvent) {
  const target = e.target as HTMLElement
  if (target.tagName === 'INPUT' && target.getAttribute('type') === 'checkbox') {
    const lineIdx = Number(target.getAttribute('data-task-line'))
    if (!Number.isNaN(lineIdx)) {
      emit('update:modelValue', toggleMarkdownTaskLine(props.modelValue, lineIdx))
    }
  }
}

async function copySelection() {
  if (!selectedText.value) return
  await nativeBridge.writeClipboardText(selectedText.value)
}

function triggerAi(useSelection: boolean) {
  const isSel = useSelection && selectedText.value.length > 0
  emit('openAi', {
    text: isSel ? selectedText.value : props.modelValue,
    isSelection: isSel,
    selectionStart: isSel ? selectionRange.value.start : 0,
    selectionEnd: isSel ? selectionRange.value.end : props.modelValue.length,
  })
}

function focusEditor() {
  textareaRef.value?.focus()
}

defineExpose({ focusEditor })
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col bg-app-editor border border-border rounded-[var(--radius)] overflow-hidden">
    <!-- Compact Toolbar (30px height, U03) -->
    <div class="h-[30px] shrink-0 flex items-center justify-between gap-1 px-1.5 border-b border-border bg-card">
      <div class="flex items-center gap-0.5 overflow-hidden">
        <QdTooltip content="标题">
          <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="标题" @click="insertLinePrefix('## ')">
            <Heading class="w-3.5 h-3.5" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="加粗">
          <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="加粗" @click="wrapSelection('**')">
            <Bold class="w-3.5 h-3.5" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="斜体">
          <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="斜体" @click="wrapSelection('*')">
            <Italic class="w-3.5 h-3.5" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="无序列表">
          <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="无序列表" @click="insertLinePrefix('- ')">
            <List class="w-3.5 h-3.5" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="任务列表">
          <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="任务列表" @click="insertLinePrefix('- [ ] ')">
            <CheckSquare class="w-3.5 h-3.5" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="链接">
          <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="插入链接" @click="wrapSelection('[', '](https://)', '链接标题')">
            <Link2 class="w-3.5 h-3.5" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="行内代码">
          <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="行内代码" @click="wrapSelection('`')">
            <Code class="w-3.5 h-3.5" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>

        <QdDropdown :items="moreToolbarItems" align="start" @select="handleMoreAction">
          <QdButton variant="ghost" size="icon" class="h-6 w-6" title="更多格式" aria-label="更多格式">
            <MoreHorizontal class="w-3.5 h-3.5" :stroke-width="1.75" />
          </QdButton>
        </QdDropdown>
      </div>

      <div class="flex items-center gap-1 shrink-0">
        <QdTooltip content="AI 辅助当前内容">
          <QdButton variant="ghost" size="sm" class="h-6 px-1.5 text-[11px]" @click="triggerAi(true)">
            <Sparkles class="w-3 h-3 text-primary" :stroke-width="1.75" />
            <span>AI</span>
          </QdButton>
        </QdTooltip>
        <QdTooltip :content="mode === 'visual' ? '切换到 Markdown 源码' : '切换到阅读预览'">
          <QdButton
            variant="ghost"
            size="sm"
            class="h-6 px-1.5 text-[11px]"
            :class="mode === 'source' ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'"
            @click="mode = mode === 'visual' ? 'source' : 'visual'"
          >
            <FileCode2 v-if="mode === 'visual'" class="w-3 h-3" :stroke-width="1.75" />
            <Eye v-else class="w-3 h-3" :stroke-width="1.75" />
            <span>{{ mode === 'visual' ? '源码' : '预览' }}</span>
          </QdButton>
        </QdTooltip>
      </div>
    </div>

    <!-- Optional Title Input -->
    <input
      v-if="showTitleInput"
      type="text"
      :value="title"
      placeholder="输入标题"
      class="w-full px-2.5 pt-2 pb-1 text-[14px] leading-[20px] font-semibold bg-transparent text-foreground placeholder:text-muted-foreground/70 outline-none border-none"
      @input="emit('update:title', ($event.target as HTMLInputElement).value)"
    />

    <!-- Floating Selection Bar (when text selected in editor) -->
    <div
      v-if="selectedText.length > 0 && visualEditing"
      class="mx-2.5 mb-1 px-1.5 py-0.5 flex items-center gap-1 rounded-[var(--radius)] bg-popover border border-border text-[11px] self-start shadow-xs"
    >
      <span class="text-muted-foreground mr-1 tabular-nums">已选 {{ selectedText.length }} 字</span>
      <button type="button" class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:bg-muted cursor-pointer" @click="copySelection">
        <Copy class="w-3 h-3" /> 复制
      </button>
      <button type="button" class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:bg-muted cursor-pointer" @click="emit('convertToTodo', selectedText)">
        <ListTodo class="w-3 h-3" /> 转待办
      </button>
      <button type="button" class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:bg-muted cursor-pointer" @click="emit('createReminder', selectedText)">
        <Bell class="w-3 h-3" /> 提醒
      </button>
      <button type="button" class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded hover:bg-muted cursor-pointer" @click="translateSelectionInline">
        <Languages class="w-3 h-3 text-info" /> 翻译
      </button>
      <button type="button" class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-primary font-medium hover:bg-accent cursor-pointer" @click="triggerAi(true)">
        <Sparkles class="w-3 h-3" /> AI
      </button>
    </div>

    <div
      v-if="inlineTranslation"
      class="mx-2.5 mb-1.5 px-2.5 py-1.5 rounded-[var(--radius)] bg-popover border border-border text-[13px] flex items-start justify-between gap-2 shadow-2xs"
    >
      <span class="text-foreground select-text break-words">{{ inlineTranslation }}</span>
      <button type="button" class="text-[12px] text-muted-foreground hover:text-foreground cursor-pointer shrink-0" @click="inlineTranslation = null">关闭</button>
    </div>

    <!-- Main Editor Body -->
    <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div
        v-if="mode === 'visual' && !visualEditing"
        class="flex-1 overflow-y-auto px-2.5 py-1.5 qd-md-content cursor-text"
        @click="onPreviewClick"
        @dblclick="visualEditing = true"
        v-html="renderedHtml || `<p class='text-muted-foreground'>${placeholder}</p>`"
      />
      <textarea
        v-else
        ref="textareaRef"
        :value="modelValue"
        :placeholder="placeholder"
        :class="
          mode === 'source'
            ? 'flex-1 w-full resize-none bg-transparent px-2.5 py-1.5 font-mono text-[12px] leading-[19px] text-foreground placeholder:text-muted-foreground/70 outline-none overflow-y-auto'
            : 'flex-1 w-full resize-none bg-transparent px-2.5 py-1.5 text-[14px] leading-[22px] text-foreground placeholder:text-muted-foreground/70 outline-none overflow-y-auto'
        "
        @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
        @select="updateSelection"
        @keyup="updateSelection"
        @mouseup="updateSelection"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
        @keydown="onTextareaKeydown"
      />
    </div>

    <!-- Compact Status Footer -->
    <div class="h-6 shrink-0 flex items-center justify-between px-2.5 border-t border-border bg-card text-[11px] leading-[16px] text-muted-foreground">
      <div class="flex items-center gap-2 min-w-0">
        <span class="tabular-nums">{{ charCount }} 字</span>
        <button
          v-if="mode === 'visual'"
          type="button"
          class="text-primary hover:underline cursor-pointer"
          @click="visualEditing = !visualEditing"
        >
          {{ visualEditing ? '预览' : '编辑' }}
        </button>
        <span v-if="saveStatus === 'saving'" class="text-muted-foreground">保存中…</span>
        <span v-else-if="saveStatus === 'saved'" class="text-success">已保存</span>
        <span v-else-if="saveStatus === 'error'" class="text-destructive flex items-center gap-1">
          {{ saveErrorMessage || '保存失败' }}
          <button type="button" class="underline cursor-pointer" @click="emit('retrySave')">重试</button>
        </span>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <slot name="footer-right" />
      </div>
    </div>
  </div>
</template>
