<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus, Pin, Search, FileText } from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { formatRelativeTime } from '@/utils/dateUtils'
import { extractPlainSnippet } from '@/utils/markdown'
import { cn } from '@/utils/cn'

const appStore = useAppStore()
const dataStore = useDataStore()

const query = ref('')

const notes = computed(() => {
  const q = query.value.trim().toLowerCase()
  const list = dataStore.activeNotes
  if (!q) return list
  return list.filter(
    (n) => n.title.toLowerCase().includes(q) || n.markdown.toLowerCase().includes(q)
  )
})

function createAndOpenNote() {
  const note = dataStore.createNote('')
  appStore.openNoteEditor(note.id)
}
</script>

<template>
  <aside
    aria-label="快速切换笔记"
    class="w-[208px] shrink-0 h-full bg-background border-r border-border flex flex-col min-h-0 select-none"
  >
    <!-- Header -->
    <div class="h-9 shrink-0 px-2.5 flex items-center justify-between gap-1 border-b border-border/70">
      <div class="flex items-center gap-1.5 min-w-0">
        <FileText class="w-3.5 h-3.5 text-primary shrink-0" :stroke-width="1.75" />
        <span class="text-[12px] font-semibold text-foreground truncate">快速切换笔记</span>
        <span class="text-[11px] text-muted-foreground tabular-nums">({{ notes.length }})</span>
      </div>
      <QdTooltip content="新建笔记">
        <QdButton
          variant="ghost"
          size="icon"
          class="h-6 w-6"
          aria-label="新建笔记"
          @click="createAndOpenNote"
        >
          <Plus class="w-3.5 h-3.5 text-primary" :stroke-width="2" />
        </QdButton>
      </QdTooltip>
    </div>

    <!-- Compact Search -->
    <div class="p-2 pb-1.5 shrink-0">
      <div class="h-7 px-2 flex items-center gap-1.5 rounded-[var(--radius)] bg-card border border-input focus-within:border-ring">
        <Search class="w-3 h-3 text-muted-foreground shrink-0" :stroke-width="1.75" />
        <input
          v-model="query"
          type="text"
          placeholder="筛选笔记…"
          aria-label="筛选笔记"
          class="flex-1 min-w-0 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground outline-none"
        />
      </div>
    </div>

    <!-- Notes Quick Switcher List -->
    <div class="flex-1 min-h-0 overflow-y-auto px-1.5 pb-2 space-y-0.5">
      <div
        v-if="notes.length === 0"
        class="py-8 px-2 text-center text-[11px] leading-[17px] text-muted-foreground"
      >
        <p>{{ query ? '没有匹配的笔记' : '还没有笔记' }}</p>
        <button
          v-if="!query"
          type="button"
          class="mt-1.5 text-primary hover:underline cursor-pointer"
          @click="createAndOpenNote"
        >
          + 新建第一篇笔记
        </button>
      </div>

      <button
        v-for="note in notes"
        :key="note.id"
        type="button"
        :class="
          cn(
            'w-full px-2 py-1.5 rounded-[var(--radius)] text-left transition-colors cursor-pointer block',
            'focus-visible:outline-2 focus-visible:outline-ring',
            appStore.currentPage === 'U03' && appStore.activeNoteId === note.id
              ? 'bg-accent text-accent-foreground'
              : 'hover:bg-muted/80 text-foreground'
          )
        "
        @click="appStore.openNoteEditor(note.id)"
      >
        <div class="flex items-center justify-between gap-1">
          <div class="flex items-center gap-1 min-w-0">
            <Pin v-if="note.pinned" class="w-3 h-3 text-primary shrink-0" :stroke-width="1.75" />
            <span class="text-[12px] leading-[17px] font-medium truncate">
              {{ note.title }}
            </span>
          </div>
          <span class="text-[10px] text-muted-foreground shrink-0 tabular-nums">
            {{ formatRelativeTime(note.updatedAt) }}
          </span>
        </div>
        <p
          v-if="extractPlainSnippet(note.markdown, 32)"
          class="mt-0.5 text-[11px] leading-[15px] text-muted-foreground truncate"
        >
          {{ extractPlainSnippet(note.markdown, 32) }}
        </p>
      </button>
    </div>
  </aside>
</template>
