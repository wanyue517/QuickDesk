<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus, Pin, MoreHorizontal, Search } from 'lucide-vue-next'
import MasterDetailShell from '@/components/common/MasterDetailShell.vue'
import PageHeader from '@/components/common/PageHeader.vue'
import FilterMenu from '@/components/common/FilterMenu.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import NoteEditorView from '@/views/NoteEditorView.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import QdContextMenu from '@/components/ui/QdContextMenu.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import type { Note } from '@/types/models'
import { extractPlainSnippet, NOTE_TEMPLATES } from '@/utils/markdown'
import { formatRelativeTime } from '@/utils/dateUtils'
import { splitTextToTodos } from '@/utils/taskSplitter'
import { nativeBridge } from '@/services/bridge'
import { cn } from '@/utils/cn'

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

const hasDetail = computed(() => Boolean(appStore.activeNoteId))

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
    label: t.label,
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
    { id: 'copy_md', label: '复制全文' },
    { id: 'to_todo', label: '转为待办' },
    { id: 'remind', label: '添加提醒' },
    { id: 'pin', label: note.pinned ? '取消置顶' : '置顶', dividerBefore: true },
    { id: 'archive', label: note.archivedAt ? '取消归档' : '归档' },
    { id: 'delete', label: '删除', destructive: true, dividerBefore: true },
  ]
}

async function handleRowAction(note: Note, actionId: string) {
  if (actionId === 'copy_md') {
    await nativeBridge.writeClipboardText(note.markdown)
    appStore.showToast('已复制')
  } else if (actionId === 'to_todo') {
    const split = splitTextToTodos(note.markdown)
    if (split.candidates.length > 1) {
      appStore.openBatchTodoPreview(note.markdown, split)
    } else {
      dataStore.createTask({ title: note.title })
      appStore.showToast('已转为待办')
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
    appStore.showToast(next ? '已归档' : '已恢复')
  } else if (actionId === 'delete') {
    dataStore.softDeleteNote(note.id)
    if (appStore.activeNoteId === note.id) appStore.activeNoteId = null
    appStore.registerUndo('已删除笔记', () => dataStore.restoreNote(note.id), '已移至回收站')
  }
}
</script>

<template>
  <MasterDetailShell
    :has-detail="hasDetail"
    empty-text="选择左侧笔记进行编辑"
    empty-action-label="新建笔记"
    @empty-action="createBlankNote"
  >
    <template #list="{ isSidebar }">
      <PageHeader title="笔记" :subtitle="`${filteredNotes.length}`">
        <template #actions>
          <QdButton
            variant="ghost"
            size="icon"
            title="搜索"
            aria-label="搜索笔记"
            @click="showSearch = !showSearch"
          >
            <Search class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
          </QdButton>
          <FilterMenu v-if="!isSidebar" v-model="filter" :options="filterOptions" />
          <QdDropdown :items="templateItems" @select="handleNewMenu">
            <QdButton variant="primary" size="sm">
              <Plus class="w-3.5 h-3.5" :stroke-width="1.75" />
              <span v-if="!isSidebar">新建</span>
            </QdButton>
          </QdDropdown>
        </template>
      </PageHeader>

      <div v-if="showSearch || isSidebar" class="mb-2.5 shrink-0">
        <QdInput v-model="query" placeholder="搜索笔记…" aria-label="搜索笔记" class="h-8 text-[14px]" />
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">
        <EmptyErrorState
          v-if="filteredNotes.length === 0 && (query || filter !== 'all')"
          message="没有匹配的笔记"
          action-label="清除筛选"
          @action="query = ''; filter = 'all'"
        />
        <EmptyErrorState
          v-else-if="filteredNotes.length === 0"
          message="暂无笔记"
          action-label="新建笔记"
          @action="createBlankNote"
        />
        <div v-else class="space-y-1">
          <QdContextMenu
            v-for="note in filteredNotes"
            :key="note.id"
            :items="rowMenuItems(note)"
            @select="handleRowAction(note, $event)"
          >
            <div
              role="button"
              tabindex="0"
              :class="
                cn(
                  'group px-3 py-2 flex items-center gap-2.5 rounded-[var(--radius)] transition-colors cursor-pointer',
                  appStore.activeNoteId === note.id
                    ? 'bg-accent text-accent-foreground'
                    : 'hover:bg-muted/70'
                )
              "
              @click="appStore.openNoteEditor(note.id)"
              @keydown.enter="appStore.openNoteEditor(note.id)"
            >
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-1.5">
                  <Pin v-if="note.pinned" class="w-3.5 h-3.5 text-primary shrink-0" :stroke-width="1.75" />
                  <span class="text-[14px] leading-[22px] font-medium truncate">
                    {{ note.title }}
                  </span>
                </div>
                <p
                  v-if="extractPlainSnippet(note.markdown, isSidebar ? 26 : 70)"
                  class="text-[13px] leading-[19px] text-muted-foreground truncate"
                >
                  {{ extractPlainSnippet(note.markdown, isSidebar ? 26 : 70) }}
                </p>
              </div>

              <span class="text-[12px] leading-[18px] text-muted-foreground shrink-0 tabular-nums">
                {{ formatRelativeTime(note.updatedAt) }}
              </span>

              <div v-if="!isSidebar" class="w-7 flex justify-end shrink-0" @click.stop>
                <QdDropdown :items="rowMenuItems(note)" @select="handleRowAction(note, $event)">
                  <button
                    type="button"
                    aria-label="更多"
                    class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-7 h-7 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
                  >
                    <MoreHorizontal class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
                  </button>
                </QdDropdown>
              </div>
            </div>
          </QdContextMenu>
        </div>
      </div>
    </template>

    <template #detail="{ collapsed, canCollapse, toggleSidebar }">
      <NoteEditorView
        :embedded="canCollapse"
        :sidebar-collapsed="collapsed"
        @toggle-sidebar="toggleSidebar"
      />
    </template>
  </MasterDetailShell>
</template>
