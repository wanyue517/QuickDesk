<script setup lang="ts">
import { ref } from 'vue'
import { RotateCcw, Trash2 } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import QdButton from '@/components/ui/QdButton.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { formatRelativeTime } from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()

const emptyConfirmOpen = ref(false)
const permDeleteTarget = ref<{ kind: 'note' | 'task' | 'reminder' | 'calendar'; id: string; title: string } | null>(null)
const permDeleteOpen = ref(false)

function askPermDelete(item: { kind: 'note' | 'task' | 'reminder' | 'calendar'; id: string; title: string }) {
  permDeleteTarget.value = item
  permDeleteOpen.value = true
}

function confirmPermDelete() {
  if (!permDeleteTarget.value) return
  dataStore.permanentlyDeleteTrashedItem(permDeleteTarget.value.kind, permDeleteTarget.value.id)
  appStore.showToast('已永久删除')
  permDeleteTarget.value = null
}

function confirmEmptyTrash() {
  dataStore.emptyTrash()
  appStore.showToast('回收站已清空')
}

const kindLabels = {
  note: '笔记',
  task: '待办',
  reminder: '提醒',
  calendar: '日历',
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      :title="appStore.archiveTrashMode === 'archive' ? '已归档记录' : '回收站（30 天）'"
      show-back
      back-label="返回设置"
      @back="appStore.openSettings('data')"
    >
      <template #actions>
        <QdButton
          v-if="appStore.archiveTrashMode === 'trash' && dataStore.trashedItems.length > 0"
          variant="destructive"
          size="sm"
          @click="emptyConfirmOpen = true"
        >
          清空回收站
        </QdButton>
      </template>
    </PageHeader>

    <!-- Archive Mode -->
    <div v-if="appStore.archiveTrashMode === 'archive'" class="flex-1 min-h-0 overflow-y-auto divide-y divide-border/50">
      <EmptyErrorState
        v-if="dataStore.archivedNotes.length === 0"
        message="暂无已归档的笔记"
      />
      <div
        v-for="note in dataStore.archivedNotes"
        :key="note.id"
        class="h-[var(--app-row-height)] px-2 flex items-center justify-between gap-2 hover:bg-muted/60 rounded-[var(--radius)]"
      >
        <span class="truncate text-[13px] text-foreground">{{ note.title }}</span>
        <div class="flex items-center gap-1 shrink-0">
          <QdButton variant="secondary" size="sm" @click="dataStore.archiveNote(note.id, false); appStore.showToast('已移出归档')">
            取消归档
          </QdButton>
        </div>
      </div>
    </div>

    <!-- Trash Mode -->
    <div v-else class="flex-1 min-h-0 overflow-y-auto divide-y divide-border/50">
      <EmptyErrorState
        v-if="dataStore.trashedItems.length === 0"
        message="回收站为空"
      />
      <div
        v-for="item in dataStore.trashedItems"
        :key="`${item.kind}-${item.id}`"
        class="h-[var(--app-row-height)] px-2 flex items-center gap-2 hover:bg-muted/60 rounded-[var(--radius)]"
      >
        <span class="px-1.5 py-0.5 text-[10px] rounded bg-muted text-muted-foreground shrink-0">
          {{ kindLabels[item.kind] }}
        </span>
        <span class="flex-1 min-w-0 truncate text-[13px] text-foreground">{{ item.title }}</span>
        <span class="text-[11px] text-muted-foreground tabular-nums shrink-0">
          {{ formatRelativeTime(item.deletedAt) }}
        </span>
        <div class="flex items-center gap-0.5 shrink-0">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-6 w-6"
            title="恢复"
            aria-label="恢复"
            @click="dataStore.restoreTrashedItem(item.kind, item.id); appStore.showToast('已恢复（过期提醒不会自动重新触发）')"
          >
            <RotateCcw class="w-3.5 h-3.5 text-primary" />
          </QdButton>
          <QdButton
            variant="ghost"
            size="icon"
            class="h-6 w-6"
            title="永久删除"
            aria-label="永久删除"
            @click="askPermDelete(item)"
          >
            <Trash2 class="w-3.5 h-3.5 text-destructive" />
          </QdButton>
        </div>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="permDeleteOpen"
      title="永久删除此记录"
      :description="`永久删除「${permDeleteTarget?.title || ''}」后将无法恢复，确认继续吗？`"
      confirm-label="永久删除"
      destructive
      @confirm="confirmPermDelete"
    />

    <ConfirmDialog
      v-model:open="emptyConfirmOpen"
      title="清空回收站"
      :description="`即将永久删除回收站中的全部 ${dataStore.trashedItems.length} 项记录，此操作不可恢复。`"
      confirm-label="确认清空"
      destructive
      @confirm="confirmEmptyTrash"
    />
  </div>
</template>
