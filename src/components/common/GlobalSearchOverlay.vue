<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  Search,
  FileText,
  ListTodo,
  Bell,
  CalendarDays,
  Clipboard,
  Plus,
  Archive,
  Trash2,
} from 'lucide-vue-next'
import FilterMenu from '@/components/common/FilterMenu.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { useImeGuard } from '@/utils/ime'
import { formatRelativeTime } from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()
const { onCompositionStart, onCompositionEnd, shouldIgnoreKey } = useImeGuard()

const query = ref('')
const typeFilter = ref<'all' | 'note' | 'task' | 'reminder' | 'calendar' | 'archived'>('all')
const selectedIdx = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)

const filterOptions = [
  { id: 'all', label: '全部类型' },
  { id: 'note', label: '仅笔记' },
  { id: 'task', label: '仅待办' },
  { id: 'reminder', label: '仅提醒' },
  { id: 'calendar', label: '仅日历' },
  { id: 'archived', label: '已归档' },
]

watch(
  () => appStore.searchOpen,
  (open) => {
    if (open) {
      query.value = ''
      typeFilter.value = 'all'
      selectedIdx.value = 0
      void nextTick(() => inputRef.value?.focus())
    }
  }
)

interface SearchResultItem {
  id: string
  kind: 'command' | 'note' | 'task' | 'reminder' | 'calendar' | 'clipboard'
  title: string
  meta: string
  run: () => void
}

const results = computed<SearchResultItem[]>(() => {
  const q = query.value.trim().toLowerCase()
  const items: SearchResultItem[] = []

  // Quick commands when query is empty
  if (!q && typeFilter.value === 'all') {
    items.push(
      {
        id: 'cmd_new_note',
        kind: 'command',
        title: '新建笔记',
        meta: '命令',
        run: () => {
          const n = dataStore.createNote('')
          appStore.openNoteEditor(n.id)
        },
      },
      {
        id: 'cmd_new_todo',
        kind: 'command',
        title: '新建待办',
        meta: '命令',
        run: () => appStore.navigateTab('todos'),
      },
      {
        id: 'cmd_new_reminder',
        kind: 'command',
        title: '新建提醒',
        meta: '命令',
        run: () => appStore.openReminderForm(),
      },
      {
        id: 'cmd_open_clipboard',
        kind: 'command',
        title: '打开剪贴板历史',
        meta: '命令',
        run: () => appStore.navigateTab('clipboard'),
      },
      {
        id: 'cmd_open_trash',
        kind: 'command',
        title: '查看回收站',
        meta: `${dataStore.trashedItems.length} 项`,
        run: () => appStore.openArchiveOrTrash('trash'),
      }
    )
  }

  const matches = (text: string) => !q || text.toLowerCase().includes(q)

  if (typeFilter.value === 'archived') {
    for (const n of dataStore.archivedNotes) {
      if (matches(`${n.title} ${n.markdown}`)) {
        items.push({
          id: n.id,
          kind: 'note',
          title: n.title,
          meta: `已归档 · ${formatRelativeTime(n.updatedAt)}`,
          run: () => appStore.openNoteEditor(n.id),
        })
      }
    }
    return items
  }

  if (typeFilter.value === 'all' || typeFilter.value === 'note') {
    for (const n of dataStore.activeNotes) {
      if (matches(`${n.title} ${n.markdown}`)) {
        items.push({
          id: n.id,
          kind: 'note',
          title: n.title,
          meta: formatRelativeTime(n.updatedAt),
          run: () => appStore.openNoteEditor(n.id),
        })
      }
    }
  }

  if (typeFilter.value === 'all' || typeFilter.value === 'task') {
    for (const t of dataStore.activeTasks) {
      if (matches(`${t.title} ${t.description}`)) {
        items.push({
          id: t.id,
          kind: 'task',
          title: t.title,
          meta: t.status === 'completed' ? '已完成' : '待办',
          run: () => appStore.openTaskDetail(t.id, t.groupId),
        })
      }
    }
  }

  if (typeFilter.value === 'all' || typeFilter.value === 'reminder') {
    for (const r of dataStore.activeReminders) {
      if (matches(r.content)) {
        items.push({
          id: r.id,
          kind: 'reminder',
          title: r.content,
          meta: r.status === 'due' ? '已到期' : '提醒',
          run: () => appStore.openReminderForm({ reminderId: r.id }),
        })
      }
    }
  }

  if (typeFilter.value === 'all' || typeFilter.value === 'calendar') {
    for (const c of dataStore.activeCalendarEntries) {
      if (matches(`${c.localDate} ${c.title} ${c.markdown}`)) {
        items.push({
          id: c.id,
          kind: 'calendar',
          title: `${c.localDate} · ${c.title || '每日记事'}`,
          meta: c.filledStatus === 'filled' ? '已填写' : '待填写',
          run: () => appStore.openCalendarEntryEditor(c.id, c.localDate),
        })
      }
    }
  }

  // Clipboard excluded by default unless enabled in settings (PRD F02 / U16)
  if (
    q &&
    typeFilter.value === 'all' &&
    dataStore.settings.includeClipboardInGlobalSearch
  ) {
    for (const clip of dataStore.sortedClipboardItems.slice(0, 30)) {
      if (matches(clip.content)) {
        items.push({
          id: clip.id,
          kind: 'clipboard',
          title: clip.content.slice(0, 60),
          meta: '剪贴板',
          run: () => appStore.openClipboardDetail(clip.id),
        })
      }
    }
  }

  return items.slice(0, 30)
})

function executeItem(item: SearchResultItem) {
  appStore.searchOpen = false
  item.run()
}

function onKeydown(e: KeyboardEvent) {
  if (shouldIgnoreKey(e)) return
  if (e.key === 'Escape') {
    e.preventDefault()
    appStore.searchOpen = false
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    selectedIdx.value = Math.min(Math.max(0, results.value.length - 1), selectedIdx.value + 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    selectedIdx.value = Math.max(0, selectedIdx.value - 1)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const item = results.value[selectedIdx.value]
    if (item) executeItem(item)
  }
}
</script>

<template>
  <div
    v-if="appStore.searchOpen"
    class="fixed inset-0 z-40 bg-foreground/20 flex items-start justify-center pt-10 px-3"
    @click.self="appStore.searchOpen = false"
  >
    <div
      class="w-full max-w-[440px] max-h-[240px] flex flex-col rounded-[var(--app-popover-radius)] bg-popover text-popover-foreground border border-border shadow-lg overflow-hidden"
      @keydown="onKeydown"
    >
      <div class="h-9 shrink-0 px-2.5 flex items-center gap-2 border-b border-border">
        <Search class="w-4 h-4 text-muted-foreground shrink-0" :stroke-width="1.75" />
        <input
          ref="inputRef"
          v-model="query"
          type="text"
          placeholder="搜索笔记、待办、提醒、日历或输入命令…"
          aria-label="全局搜索"
          class="flex-1 min-w-0 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground outline-none"
          @compositionstart="onCompositionStart"
          @compositionend="onCompositionEnd"
        />
        <FilterMenu v-model="typeFilter" :options="filterOptions" />
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto p-1">
        <div
          v-if="results.length === 0"
          class="py-6 text-center text-[12px] text-muted-foreground"
        >
          没有找到匹配结果，请尝试调整关键词或筛选类型
        </div>
        <div v-else class="space-y-0.5">
          <button
            v-for="(item, idx) in results"
            :key="`${item.kind}-${item.id}`"
            type="button"
            class="w-full h-8 px-2 rounded-[var(--radius)] flex items-center gap-2 text-left cursor-pointer transition-colors"
            :class="idx === selectedIdx ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'"
            @mouseenter="selectedIdx = idx"
            @click="executeItem(item)"
          >
            <Trash2 v-if="item.id === 'cmd_open_trash'" class="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <Plus v-else-if="item.kind === 'command'" class="w-3.5 h-3.5 text-primary shrink-0" />
            <Archive v-else-if="typeFilter === 'archived'" class="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <FileText v-else-if="item.kind === 'note'" class="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <ListTodo v-else-if="item.kind === 'task'" class="w-3.5 h-3.5 text-primary shrink-0" />
            <Bell v-else-if="item.kind === 'reminder'" class="w-3.5 h-3.5 text-warning shrink-0" />
            <CalendarDays v-else-if="item.kind === 'calendar'" class="w-3.5 h-3.5 text-info shrink-0" />
            <Clipboard v-else class="w-3.5 h-3.5 text-muted-foreground shrink-0" />

            <span class="flex-1 min-w-0 truncate text-[12px]">{{ item.title }}</span>
            <span class="text-[11px] text-muted-foreground shrink-0 tabular-nums">{{ item.meta }}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
