<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useEditor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import { Markdown } from 'tiptap-markdown'
import {
  Heading,
  Bold,
  Italic,
  List,
  CheckSquare,
  Link2,
  Code,
  MoreHorizontal,
  Code2,
  FileText,
  Copy,
  ListTodo,
  Bell,
  Sparkles,
  Languages,
  Check,
  X,
} from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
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
    placeholder: '开始输入内容，支持 Markdown 实时排版…',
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

// Typora-style live WYSIWYG by default, with lossless Markdown source toggle
const viewMode = ref<'wysiwyg' | 'source'>('wysiwyg')
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const lastEmittedMarkdown = ref(props.modelValue)

// Inline link input bar (avoids native window.prompt)
const showLinkInput = ref(false)
const linkUrlInput = ref('')
const linkInputRef = ref<HTMLInputElement | null>(null)

// Selection floating bar state
const selectedText = ref('')
const selectionRange = ref<{ start: number; end: number }>({ start: 0, end: 0 })
const inlineTranslation = ref<string | null>(null)
const inlineTranslating = ref(false)

function getEditorMarkdown(ed: { storage: unknown; getText: () => string }): string {
  const storage = ed.storage as { markdown?: { getMarkdown?: () => string } }
  return storage.markdown?.getMarkdown?.() ?? ed.getText()
}

const editor = useEditor({
  content: props.modelValue,
  extensions: [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
    }),
    Link.configure({
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
    }),
    Placeholder.configure({
      placeholder: () => props.placeholder,
    }),
    Markdown.configure({
      html: false,
      tightLists: true,
      bulletListMarker: '-',
      linkify: true,
      breaks: true,
      transformPastedText: true,
      transformCopiedText: true,
    }),
  ],
  editorProps: {
    attributes: {
      class: 'qd-tiptap-editor qd-md-content outline-none min-h-full px-3.5 py-2.5',
    },
    handleKeyDown(view, event) {
      if (view.composing || shouldIgnoreKey(event)) return false
      if ((event.ctrlKey || event.metaKey) && (event.key === 'Enter' || event.key.toLowerCase() === 's')) {
        event.preventDefault()
        emit('submit')
        return true
      }
      return false
    },
  },
  onUpdate({ editor: ed }) {
    const md = getEditorMarkdown(ed)
    if (md !== lastEmittedMarkdown.value) {
      lastEmittedMarkdown.value = md
      emit('update:modelValue', md)
    }
  },
  onSelectionUpdate({ editor: ed }) {
    const { from, to } = ed.state.selection
    if (from !== to) {
      const text = ed.state.doc.textBetween(from, to, '\n').trim()
      selectedText.value = text
      const idx = text ? props.modelValue.indexOf(text) : -1
      selectionRange.value =
        idx >= 0 ? { start: idx, end: idx + text.length } : { start: 0, end: props.modelValue.length }
    } else {
      selectedText.value = ''
      selectionRange.value = { start: 0, end: 0 }
    }
  },
})

// Sync external modelValue changes (e.g., switching notes, AI apply, source mode edits) into Tiptap
watch(
  () => props.modelValue,
  (val) => {
    if (val === lastEmittedMarkdown.value) return
    lastEmittedMarkdown.value = val
    if (editor.value && viewMode.value === 'wysiwyg') {
      const currentMd = getEditorMarkdown(editor.value)
      if (currentMd !== val) {
        editor.value.commands.setContent(val, false)
      }
    }
  }
)

onBeforeUnmount(() => {
  editor.value?.destroy()
})

function toggleViewMode() {
  if (viewMode.value === 'wysiwyg') {
    viewMode.value = 'source'
    selectedText.value = ''
    showLinkInput.value = false
    void nextTick(() => textareaRef.value?.focus())
  } else {
    viewMode.value = 'wysiwyg'
    selectedText.value = ''
    showLinkInput.value = false
    if (editor.value) {
      const currentMd = getEditorMarkdown(editor.value)
      if (currentMd !== props.modelValue) {
        lastEmittedMarkdown.value = props.modelValue
        editor.value.commands.setContent(props.modelValue, false)
      }
      void nextTick(() => editor.value?.commands.focus())
    }
  }
}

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

const charCount = computed(() => props.modelValue.replace(/\s/g, '').length)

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

// Source-mode raw text helpers
function updateSourceSelection() {
  const el = textareaRef.value
  if (!el) return
  const start = el.selectionStart ?? 0
  const end = el.selectionEnd ?? 0
  selectionRange.value = { start, end }
  selectedText.value = start !== end ? props.modelValue.slice(start, end) : ''
}

function wrapSourceSelection(prefix: string, suffix = prefix, placeholder = '文本') {
  const el = textareaRef.value
  const val = props.modelValue
  const start = el?.selectionStart ?? val.length
  const end = el?.selectionEnd ?? val.length
  const selected = val.slice(start, end) || placeholder
  const next = `${val.slice(0, start)}${prefix}${selected}${suffix}${val.slice(end)}`
  lastEmittedMarkdown.value = next
  emit('update:modelValue', next)
  void nextTick(() => {
    if (!el) return
    el.focus()
    el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length)
    updateSourceSelection()
  })
}

function insertSourceLinePrefix(prefix: string) {
  const el = textareaRef.value
  const val = props.modelValue
  const start = el?.selectionStart ?? val.length
  const lineStart = val.lastIndexOf('\n', start - 1) + 1
  const next = `${val.slice(0, lineStart)}${prefix}${val.slice(lineStart)}`
  lastEmittedMarkdown.value = next
  emit('update:modelValue', next)
  void nextTick(() => {
    if (!el) return
    el.focus()
    el.setSelectionRange(start + prefix.length, start + prefix.length)
  })
}

function onSourceInput(e: Event) {
  const val = (e.target as HTMLTextAreaElement).value
  lastEmittedMarkdown.value = val
  emit('update:modelValue', val)
}

// Unified formatting commands (WYSIWYG via Tiptap, Source via raw Markdown)
function applyHeading(level: 1 | 2 | 3) {
  if (viewMode.value === 'wysiwyg' && editor.value) {
    editor.value.chain().focus().toggleHeading({ level }).run()
  } else {
    insertSourceLinePrefix(`${'#'.repeat(level)} `)
  }
}

function applyBold() {
  if (viewMode.value === 'wysiwyg' && editor.value) {
    editor.value.chain().focus().toggleBold().run()
  } else {
    wrapSourceSelection('**')
  }
}

function applyItalic() {
  if (viewMode.value === 'wysiwyg' && editor.value) {
    editor.value.chain().focus().toggleItalic().run()
  } else {
    wrapSourceSelection('*')
  }
}

function applyBulletList() {
  if (viewMode.value === 'wysiwyg' && editor.value) {
    editor.value.chain().focus().toggleBulletList().run()
  } else {
    insertSourceLinePrefix('- ')
  }
}

function applyTaskList() {
  if (viewMode.value === 'wysiwyg' && editor.value) {
    editor.value.chain().focus().toggleTaskList().run()
  } else {
    insertSourceLinePrefix('- [ ] ')
  }
}

function applyInlineCode() {
  if (viewMode.value === 'wysiwyg' && editor.value) {
    editor.value.chain().focus().toggleCode().run()
  } else {
    wrapSourceSelection('`')
  }
}

function openLinkBar() {
  if (viewMode.value === 'source') {
    wrapSourceSelection('[', '](https://)', '链接标题')
    return
  }
  if (!editor.value) return
  const existingHref = editor.value.getAttributes('link').href as string | undefined
  linkUrlInput.value = existingHref || 'https://'
  showLinkInput.value = true
  void nextTick(() => {
    linkInputRef.value?.focus()
    linkInputRef.value?.select()
  })
}

function confirmLink() {
  if (!editor.value) return
  const url = linkUrlInput.value.trim()
  if (!url || url === 'https://') {
    editor.value.chain().focus().extendMarkRange('link').unsetLink().run()
  } else {
    const { from, to } = editor.value.state.selection
    if (from === to) {
      editor.value
        .chain()
        .focus()
        .insertContent(`<a href="${url}">${url}</a>`)
        .run()
    } else {
      editor.value.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
    }
  }
  showLinkInput.value = false
}

function handleMoreAction(id: string) {
  if (id === 'copy_md') {
    void nativeBridge.writeClipboardText(props.modelValue)
    return
  }
  if (viewMode.value === 'wysiwyg' && editor.value) {
    const chain = editor.value.chain().focus()
    switch (id) {
      case 'h1':
        chain.toggleHeading({ level: 1 }).run()
        break
      case 'h2':
        chain.toggleHeading({ level: 2 }).run()
        break
      case 'h3':
        chain.toggleHeading({ level: 3 }).run()
        break
      case 'strike':
        chain.toggleStrike().run()
        break
      case 'quote':
        chain.toggleBlockquote().run()
        break
      case 'ol':
        chain.toggleOrderedList().run()
        break
      case 'codeblock':
        chain.toggleCodeBlock().run()
        break
      case 'hr':
        chain.setHorizontalRule().run()
        break
      case 'undo':
        chain.undo().run()
        break
      case 'redo':
        chain.redo().run()
        break
    }
    return
  }

  switch (id) {
    case 'h1':
      insertSourceLinePrefix('# ')
      break
    case 'h2':
      insertSourceLinePrefix('## ')
      break
    case 'h3':
      insertSourceLinePrefix('### ')
      break
    case 'strike':
      wrapSourceSelection('~~')
      break
    case 'quote':
      insertSourceLinePrefix('> ')
      break
    case 'ol':
      insertSourceLinePrefix('1. ')
      break
    case 'codeblock':
      wrapSourceSelection('\n```\n', '\n```\n', '代码内容')
      break
    case 'hr': {
      const next = `${props.modelValue}\n\n---\n`
      lastEmittedMarkdown.value = next
      emit('update:modelValue', next)
      break
    }
    case 'undo':
      document.execCommand('undo')
      break
    case 'redo':
      document.execCommand('redo')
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
  if (viewMode.value === 'wysiwyg') {
    editor.value?.commands.focus()
  } else {
    textareaRef.value?.focus()
  }
}

defineExpose({ focusEditor })
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col bg-app-editor border border-border rounded-[var(--radius)] overflow-hidden">
    <!-- Toolbar -->
    <div class="h-9 shrink-0 flex items-center justify-between gap-1.5 px-2 border-b border-border bg-card">
      <div class="flex items-center gap-0.5 overflow-hidden">
        <QdTooltip content="标题">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-7 w-7"
            :class="viewMode === 'wysiwyg' && editor?.isActive('heading') ? 'bg-accent text-accent-foreground' : ''"
            aria-label="标题"
            @click="applyHeading(2)"
          >
            <Heading class="w-4 h-4" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="加粗">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-7 w-7"
            :class="viewMode === 'wysiwyg' && editor?.isActive('bold') ? 'bg-accent text-accent-foreground' : ''"
            aria-label="加粗"
            @click="applyBold"
          >
            <Bold class="w-4 h-4" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="斜体">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-7 w-7"
            :class="viewMode === 'wysiwyg' && editor?.isActive('italic') ? 'bg-accent text-accent-foreground' : ''"
            aria-label="斜体"
            @click="applyItalic"
          >
            <Italic class="w-4 h-4" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="无序列表">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-7 w-7"
            :class="viewMode === 'wysiwyg' && editor?.isActive('bulletList') ? 'bg-accent text-accent-foreground' : ''"
            aria-label="无序列表"
            @click="applyBulletList"
          >
            <List class="w-4 h-4" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="任务列表">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-7 w-7"
            :class="viewMode === 'wysiwyg' && editor?.isActive('taskList') ? 'bg-accent text-accent-foreground' : ''"
            aria-label="任务列表"
            @click="applyTaskList"
          >
            <CheckSquare class="w-4 h-4" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="链接">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-7 w-7"
            :class="viewMode === 'wysiwyg' && editor?.isActive('link') ? 'bg-accent text-accent-foreground' : ''"
            aria-label="插入链接"
            @click="openLinkBar"
          >
            <Link2 class="w-4 h-4" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
        <QdTooltip content="行内代码">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-7 w-7"
            :class="viewMode === 'wysiwyg' && editor?.isActive('code') ? 'bg-accent text-accent-foreground' : ''"
            aria-label="行内代码"
            @click="applyInlineCode"
          >
            <Code class="w-4 h-4" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>

        <QdDropdown :items="moreToolbarItems" align="start" @select="handleMoreAction($event)">
          <QdButton variant="ghost" size="icon" class="h-7 w-7" title="更多格式" aria-label="更多格式">
            <MoreHorizontal class="w-4 h-4" :stroke-width="1.75" />
          </QdButton>
        </QdDropdown>
      </div>

      <div class="flex items-center gap-1 shrink-0">
        <QdTooltip content="AI 辅助当前内容">
          <QdButton variant="ghost" size="sm" class="h-7 px-2 text-[13px]" @click="triggerAi(true)">
            <Sparkles class="w-3.5 h-3.5 text-primary" :stroke-width="1.75" />
            <span>AI</span>
          </QdButton>
        </QdTooltip>
        <QdTooltip :content="viewMode === 'wysiwyg' ? '切换 Markdown 源码' : '切换实时排版'">
          <QdButton
            variant="ghost"
            size="sm"
            class="h-7 px-2 text-[13px]"
            :class="viewMode === 'source' ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'"
            @click="toggleViewMode"
          >
            <Code2 v-if="viewMode === 'wysiwyg'" class="w-3.5 h-3.5" :stroke-width="1.75" />
            <FileText v-else class="w-3.5 h-3.5" :stroke-width="1.75" />
            <span>{{ viewMode === 'wysiwyg' ? '源码' : '排版' }}</span>
          </QdButton>
        </QdTooltip>
      </div>
    </div>

    <!-- Inline Link Input Bar -->
    <div
      v-if="showLinkInput"
      class="shrink-0 flex items-center gap-1.5 px-3 py-1.5 border-b border-border bg-card/80 text-[13px]"
    >
      <Link2 class="w-3.5 h-3.5 text-muted-foreground shrink-0" />
      <input
        ref="linkInputRef"
        v-model="linkUrlInput"
        type="url"
        placeholder="输入链接地址，留空可移除链接"
        class="flex-1 min-w-0 h-7 px-2 rounded-[var(--radius)] bg-background border border-border text-[13px] text-foreground outline-none focus:border-primary"
        @keydown.enter.prevent="confirmLink"
        @keydown.escape.prevent="showLinkInput = false"
      />
      <QdButton variant="primary" size="sm" class="h-7 px-2 text-[12px]" @click="confirmLink">
        <Check class="w-3.5 h-3.5" /> 确定
      </QdButton>
      <QdButton variant="ghost" size="icon" class="h-7 w-7" aria-label="取消" @click="showLinkInput = false">
        <X class="w-3.5 h-3.5" />
      </QdButton>
    </div>

    <!-- Optional Title Input -->
    <input
      v-if="showTitleInput"
      type="text"
      :value="title"
      placeholder="输入标题"
      class="w-full px-3.5 pt-2.5 pb-1.5 text-[18px] leading-[26px] font-semibold bg-transparent text-foreground placeholder:text-muted-foreground/70 outline-none border-none"
      @input="emit('update:title', ($event.target as HTMLInputElement).value)"
    />

    <!-- Floating Selection Bar (works in both WYSIWYG and Source modes) -->
    <div
      v-if="selectedText.length > 0"
      class="mx-3.5 mb-1.5 px-2 py-1 flex items-center gap-1.5 rounded-[var(--radius)] bg-popover border border-border text-[12px] self-start shadow-xs"
    >
      <span class="text-muted-foreground mr-1 tabular-nums">已选 {{ selectedText.length }} 字</span>
      <button type="button" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-muted cursor-pointer" @click="copySelection">
        <Copy class="w-3.5 h-3.5" /> 复制
      </button>
      <button type="button" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-muted cursor-pointer" @click="emit('convertToTodo', selectedText)">
        <ListTodo class="w-3.5 h-3.5" /> 转待办
      </button>
      <button type="button" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-muted cursor-pointer" @click="emit('createReminder', selectedText)">
        <Bell class="w-3.5 h-3.5" /> 提醒
      </button>
      <button type="button" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-muted cursor-pointer" @click="translateSelectionInline">
        <Languages class="w-3.5 h-3.5 text-info" /> 翻译
      </button>
      <button type="button" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-primary font-medium hover:bg-accent cursor-pointer" @click="triggerAi(true)">
        <Sparkles class="w-3.5 h-3.5" /> AI
      </button>
    </div>

    <div
      v-if="inlineTranslation"
      class="mx-3.5 mb-1.5 px-3 py-2 rounded-[var(--radius)] bg-popover border border-border text-[13px] flex items-start justify-between gap-2 shadow-2xs"
    >
      <span class="text-foreground select-text break-words">{{ inlineTranslation }}</span>
      <button type="button" class="text-[12px] text-muted-foreground hover:text-foreground cursor-pointer shrink-0" @click="inlineTranslation = null">关闭</button>
    </div>

    <!-- Main Editor Body -->
    <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div
        v-show="viewMode === 'wysiwyg'"
        class="flex-1 min-h-0 overflow-y-auto cursor-text"
        @click="(e) => { if (e.target === e.currentTarget) editor?.commands.focus('end') }"
      >
        <EditorContent :editor="editor" class="h-full" />
      </div>

      <textarea
        v-show="viewMode === 'source'"
        ref="textareaRef"
        :value="modelValue"
        :placeholder="placeholder"
        class="flex-1 w-full resize-none bg-transparent px-3.5 py-2.5 text-[14px] leading-[24px] font-mono text-foreground placeholder:text-muted-foreground/70 outline-none overflow-y-auto"
        @input="onSourceInput"
        @select="updateSourceSelection"
        @keyup="updateSourceSelection"
        @mouseup="updateSourceSelection"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
        @keydown="onTextareaKeydown"
      />
    </div>

    <!-- Status Footer -->
    <div class="h-7 shrink-0 flex items-center justify-between px-3 border-t border-border bg-card text-[12px] leading-[18px] text-muted-foreground">
      <div class="flex items-center gap-2.5 min-w-0">
        <span class="tabular-nums">{{ charCount }} 字</span>
        <button
          type="button"
          class="text-primary hover:underline cursor-pointer"
          @click="toggleViewMode"
        >
          {{ viewMode === 'wysiwyg' ? '源码' : '排版' }}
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
