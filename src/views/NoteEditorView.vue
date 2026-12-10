<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { MoreHorizontal, PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import MarkdownEditor from '@/components/common/MarkdownEditor.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { splitTextToTodos } from '@/utils/taskSplitter'
import { nativeBridge } from '@/services/bridge'

const props = withDefaults(
  defineProps<{
    embedded?: boolean
    sidebarCollapsed?: boolean
  }>(),
  {
    embedded: false,
    sidebarCollapsed: false,
  }
)

const emit = defineEmits<{
  toggleSidebar: []
}>()

const appStore = useAppStore()
const dataStore = useDataStore()

const note = computed(() =>
  dataStore.notes.find((n) => n.id === appStore.activeNoteId && !n.deletedAt) || null
)

const title = ref('')
const markdown = ref('')
const saveStatus = ref<'idle' | 'saving' | 'saved' | 'error'>('saved')
const saveError = ref<string | null>(null)
const editorRef = ref<InstanceType<typeof MarkdownEditor> | null>(null)

let autosaveTimer: ReturnType<typeof setTimeout> | null = null

function loadNote() {
  if (!note.value) return
  title.value = note.value.title === '无标题笔记' ? '' : note.value.title
  markdown.value = note.value.markdown
  saveStatus.value = 'saved'
}

watch(() => appStore.activeNoteId, loadNote, { immediate: true })

watch(
  () => note.value?.version,
  () => {
    if (note.value && note.value.markdown !== markdown.value) {
      markdown.value = note.value.markdown
    }
  }
)

onMounted(() => {
  editorRef.value?.focusEditor()
})

function persistNote(explicit = false) {
  if (!note.value) return
  saveStatus.value = 'saving'
  saveError.value = null
  try {
    dataStore.updateNote(note.value.id, {
      title: title.value,
      markdown: markdown.value,
    })
    saveStatus.value = 'saved'
    if (explicit) {
      appStore.showToast('已保存', { duration: 1500 })
    }
  } catch (err) {
    saveStatus.value = 'error'
    saveError.value = err instanceof Error ? err.message : '保存失败'
  }
}

watch([title, markdown], () => {
  if (!note.value) return
  if (
    note.value.markdown === markdown.value &&
    (note.value.title === title.value || (!title.value && note.value.title === '无标题笔记'))
  ) {
    return
  }
  saveStatus.value = 'saving'
  if (autosaveTimer) clearTimeout(autosaveTimer)
  autosaveTimer = setTimeout(() => persistNote(false), 350)
})

const menuItems = computed<DropdownActionItem[]>(() => [
  { id: 'copy_md', label: '复制全文' },
  { id: 'export_md', label: '导出文件' },
  { id: 'to_todo', label: '转为待办', dividerBefore: true },
  { id: 'remind', label: '添加提醒' },
  { id: 'pin', label: note.value?.pinned ? '取消置顶' : '置顶', dividerBefore: true },
  { id: 'archive', label: note.value?.archivedAt ? '取消归档' : '归档' },
  { id: 'delete', label: '删除', destructive: true, dividerBefore: true },
])

async function handleMenu(id: string) {
  if (!note.value) return
  if (id === 'copy_md') {
    await nativeBridge.writeClipboardText(markdown.value)
    appStore.showToast('已复制')
  } else if (id === 'export_md') {
    const blob = new Blob([markdown.value], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${note.value.title || 'note'}.md`
    a.click()
    URL.revokeObjectURL(url)
    appStore.showToast('已导出')
  } else if (id === 'to_todo') {
    handleConvertToTodo(markdown.value)
  } else if (id === 'remind') {
    appStore.openReminderForm({
      content: note.value.title,
      targetType: 'note',
      targetId: note.value.id,
    })
  } else if (id === 'pin') {
    dataStore.updateNote(note.value.id, { pinned: !note.value.pinned })
  } else if (id === 'archive') {
    dataStore.archiveNote(note.value.id, !note.value.archivedAt)
    appStore.activeNoteId = null
  } else if (id === 'delete') {
    const idToDelete = note.value.id
    dataStore.softDeleteNote(idToDelete)
    appStore.registerUndo('已删除笔记', () => dataStore.restoreNote(idToDelete), '已移至回收站')
    appStore.activeNoteId = null
  }
}

function handleConvertToTodo(text: string) {
  const split = splitTextToTodos(text)
  if (split.candidates.length > 1) {
    appStore.openBatchTodoPreview(text, split)
  } else if (split.candidates.length === 1) {
    const t = dataStore.createTask({
      title: split.candidates[0].title,
      description: split.candidates[0].description,
    })
    appStore.registerUndo('已转为待办', () => dataStore.permanentlyDeleteTask(t.id), '已创建待办')
  }
}

function handleCreateReminder(text: string) {
  if (!note.value) return
  appStore.openReminderForm({
    content: text.slice(0, 120),
    targetType: 'note',
    targetId: note.value.id,
  })
}

function handleOpenAi(payload: {
  text: string
  isSelection: boolean
  selectionStart: number
  selectionEnd: number
}) {
  if (!note.value) return
  appStore.openAiPanel({
    mode: 'context',
    sourceType: payload.isSelection ? 'selection' : 'note',
    sourceId: note.value.id,
    sourceVersion: note.value.version,
    label: payload.isSelection ? `已选 ${payload.text.length} 字` : note.value.title,
    text: payload.text,
    selectionStart: payload.selectionStart,
    selectionEnd: payload.selectionEnd,
  })
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      :title="note?.title || '笔记'"
      :show-back="true"
      back-label="返回列表"
      @back="persistNote(false); appStore.activeNoteId = null"
    >
      <template v-if="props.embedded" #leading>
        <QdTooltip :content="props.sidebarCollapsed ? '展开列表' : '收起列表'">
          <QdButton
            variant="ghost"
            size="icon"
            class="text-muted-foreground"
            :aria-label="props.sidebarCollapsed ? '展开列表' : '收起列表'"
            @click="emit('toggleSidebar')"
          >
            <PanelLeftOpen v-if="props.sidebarCollapsed" class="w-[18px] h-[18px]" :stroke-width="1.75" />
            <PanelLeftClose v-else class="w-[18px] h-[18px]" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
      </template>
      <template #actions>
        <QdDropdown v-if="note" :items="menuItems" @select="handleMenu">
          <QdButton variant="ghost" size="icon" title="更多" aria-label="更多">
            <MoreHorizontal class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
          </QdButton>
        </QdDropdown>
      </template>
    </PageHeader>

    <EmptyErrorState
      v-if="!note"
      variant="error"
      message="未找到该笔记"
      action-label="返回列表"
      @action="appStore.activeNoteId = null"
    />

    <MarkdownEditor
      v-else
      ref="editorRef"
      v-model="markdown"
      v-model:title="title"
      :save-status="saveStatus"
      :save-error-message="saveError"
      source-type="note"
      :source-id="note.id"
      :source-version="note.version"
      @submit="persistNote(true)"
      @retry-save="persistNote(true)"
      @convert-to-todo="handleConvertToTodo"
      @create-reminder="handleCreateReminder"
      @open-ai="handleOpenAi"
    />
  </div>
</template>
