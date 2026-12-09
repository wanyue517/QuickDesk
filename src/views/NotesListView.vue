<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus, Pin, MoreHorizontal, Search } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import FilterMenu from '@/components/common/FilterMenu.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import type { Note } from '@/types/models'
import { extractPlainSnippet, NOTE_TEMPLATES } from '@/utils/markdown'
import { formatRelativeTime } from '@/utils/dateUtils'
import { splitTextToTodos } from '@/utils/taskSplitter'
import { nativeBridge } from '@/services/bridge'

const appStore = useAppStore()
const dataStore = useDataStore()

const filter = ref<'all' | 'pinned' | 'archived'>('all')
const query = ref('')
const showSearch = ref(false)

const filterOptions = [
  { id: 'all', label: '全部' },
  { id: 'pinned', label: '置顶' },
  { id: 'archived', label: '已归档' },
]

const filteredNotes = computed(() => {
  let list: Note[]
  if (filter.value === 'archived') {
    list = dataStore.archivedNotes
  } else if (filter.value === 'pinned') {
    list = dataStore.activeNotes.filter((n) => n.pinned)
  } else {
    list = dataStore.activeNotes
  }
  const q = query.value.trim().toLowerCase()
  if (!q) return list
  return list.filter(
    (n) => n.title.toLowerCase().includes(q) || n.markdown.toLowerCase().includes(q)
  )
})

function createBlankNote() {
  const note = dataStore.createNote('')
  appStore.openNoteEditor(note.id)
}

const templateItems: DropdownActionItem[] = [
  { id: 'blank', label: '空白笔记' },
  ...NOTE_TEMPLATES.map((t, idx) => ({
    id: t.id,
    label: `模板：${t.label}`,
    dividerBefore: idx === 0,
  })),
  { id: 'open_trash', label: '回收站', dividerBefore: true },
]

function handleNewMenu(id: string) {
  if (id === 'blank') {
    createBlankNote()
  } else if (id === 'open_trash') {
    appStore.openArchiveOrTrash('trash')
  } else {
    const tpl = NOTE_TEMPLATES.find((t) => t.id === id)
    if (tpl) {
      const note = dataStore.createNote(tpl.markdown, tpl.title)
      appStore.openNoteEditor(note.id)
    }
  }
}

function rowMenuItems(note: Note): DropdownActionItem[] {
  return [
    { id: 'copy_md', label: '复制 Markdown' },
    { id: 'to_todo', label: '转为待办' },
    { id: 'remind', label: '设置提醒' },
    { id: 'pin', label: note.pinned ? '取消置顶' : '置顶', dividerBefore: true },
    { id: 'archive', label: note.archivedAt ? '取消归档' : '归档' },
    { id: 'delete', label: '删除', destructive: true, dividerBefore: true },
  ]
}

async function handleRowAction(note: Note, actionId: string) {
  if (actionId === 'copy_md') {
    await nativeBridge.writeClipboardText(note.markdown)
    appStore.showToast('已复制 Markdown')
  } else if (actionId === 'to_todo') {
    const split = splitTextToTodos(note.markdown)
    if (split.candidates.length > 1) {
      appStore.openBatchTodoPreview(note.markdown, split)
    } else {
      dataStore.createTask({ title: note.title })
      appStore.showToast('已创建待办')
    }
  } else if (actionId === 'remind') {
    appStore.openReminderForm({
      content: note.title,
      targetType: 'note',
      targetId: note.id,
    })
  } else if (actionId === 'pin') {
    dataStore.updateNote(note.id, { pinned: !note.pinned })
  } else if (actionId === 'archive') {
    const next = !note.archivedAt
    dataStore.archiveNote(note.id, next)
    appStore.showToast(next ? '已归档' : '已移出归档')
  } else if (actionId === 'delete') {
    dataStore.softDeleteNote(note.id)
    appStore.registerUndo('删除笔记', () => dataStore.restoreNote(note.id), '已移至回收站')
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader title="笔记" :subtitle="`${filteredNotes.length}`">
      <template #actions>
        <QdButton
          variant="ghost"
          size="icon"
          title="筛选笔记"
          aria-label="搜索笔记"
          @click="showSearch = !showSearch"
        >
          <Search class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
        <FilterMenu v-model="filter" :options="filterOptions" />
        <QdDropdown :items="templateItems" @select="handleNewMenu">
          <QdButton variant="primary" size="sm">
            <Plus class="w-3.5 h-3.5" :stroke-width="1.75" />
            <span>新建</span>
          </QdButton>
        </QdDropdown>
      </template>
    </PageHeader>

    <div v-if="showSearch" class="mb-2 shrink-0">
      <QdInput v-model="query" placeholder="搜索笔记标题或正文…" aria-label="搜索笔记" />
    </div>

    <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">
      <EmptyErrorState
        v-if="filteredNotes.length === 0 && (query || filter !== 'all')"
        message="没有找到符合条件的笔记"
        action-label="清除筛选"
        @action="query = ''; filter = 'all'"
      />
      <EmptyErrorState
        v-else-if="filteredNotes.length === 0"
        message="还没有笔记，随时记录你的想法或片段"
        action-label="新建笔记"
        @action="createBlankNote"
      />
      <div v-else class="divide-y divide-border/60">
        <div
          v-for="note in filteredNotes"
          :key="note.id"
          role="button"
          tabindex="0"
          class="group py-1.5 px-2 flex items-center gap-2 rounded-[var(--radius)] hover:bg-muted/70 transition-colors cursor-pointer"
          @click="appStore.openNoteEditor(note.id)"
          @keydown.enter="appStore.openNoteEditor(note.id)"
        >
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-1.5">
              <Pin v-if="note.pinned" class="w-3 h-3 text-primary shrink-0" :stroke-width="1.75" />
              <span class="text-[13px] leading-[19px] font-medium text-foreground truncate">
                {{ note.title }}
              </span>
            </div>
            <p
              v-if="extractPlainSnippet(note.markdown)"
              class="text-[12px] leading-[17px] text-muted-foreground truncate"
            >
              {{ extractPlainSnippet(note.markdown) }}
            </p>
          </div>

          <span class="text-[11px] leading-[16px] text-muted-foreground shrink-0 tabular-nums">
            {{ formatRelativeTime(note.updatedAt) }}
          </span>

          <div class="w-6 flex justify-end shrink-0" @click.stop>
            <QdDropdown :items="rowMenuItems(note)" @select="handleRowAction(note, $event)">
              <button
                type="button"
                aria-label="笔记操作"
                class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-6 h-6 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
              >
                <MoreHorizontal class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
              </button>
            </QdDropdown>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
