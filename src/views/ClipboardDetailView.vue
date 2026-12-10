<script setup lang="ts">
import { computed, ref } from 'vue'
import { Copy, Star, Trash2, FileText, ListTodo, WrapText, PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { formatRelativeTime } from '@/utils/dateUtils'
import { splitTextToTodos } from '@/utils/taskSplitter'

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

const wrapLines = ref(true)

const item = computed(() =>
  dataStore.clipboardItems.find((i) => i.id === appStore.activeClipboardId) || null
)

async function handleCopy() {
  if (!item.value) return
  const ok = await dataStore.copyClipboardItem(item.value.id)
  appStore.showToast(ok ? '已复制' : '复制失败', {
    variant: ok ? 'success' : 'destructive',
    duration: 1600,
  })
}

function saveAsNote() {
  if (!item.value) return
  const note = dataStore.createNote(item.value.content)
  appStore.showToast('已转为笔记')
  appStore.openNoteEditor(note.id)
}

function convertToTodo() {
  if (!item.value) return
  const split = splitTextToTodos(item.value.content)
  if (split.candidates.length > 1) {
    appStore.openBatchTodoPreview(item.value.content, split)
  } else {
    dataStore.createTask({ title: item.value.content.slice(0, 120) })
    appStore.showToast('已转为待办')
    appStore.navigateTab('todos')
  }
}

function removeItem() {
  if (!item.value) return
  dataStore.deleteClipboardItem(item.value.id)
  appStore.activeClipboardId = null
  appStore.showToast('已删除')
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      title="内容详情"
      :subtitle="item ? formatRelativeTime(item.capturedAt) : ''"
      show-back
      back-label="返回列表"
      @back="appStore.activeClipboardId = null"
    >
      <template v-if="props.embedded" #leading>
        <QdTooltip :content="props.sidebarCollapsed ? '展开列表' : '收起列表'">
          <QdButton
            variant="ghost"
            size="icon"
            class="text-muted-foreground"
            @click="emit('toggleSidebar')"
          >
            <PanelLeftOpen v-if="props.sidebarCollapsed" class="w-[18px] h-[18px]" :stroke-width="1.75" />
            <PanelLeftClose v-else class="w-[18px] h-[18px]" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
      </template>
      <template #actions>
        <QdButton
          v-if="item"
          variant="ghost"
          size="icon"
          title="自动换行"
          aria-label="自动换行"
          :class="wrapLines ? 'bg-accent text-accent-foreground' : ''"
          @click="wrapLines = !wrapLines"
        >
          <WrapText class="w-3.5 h-3.5" :stroke-width="1.75" />
        </QdButton>
      </template>
    </PageHeader>

    <EmptyErrorState
      v-if="!item"
      variant="error"
      message="未找到该内容"
      action-label="返回列表"
      @action="appStore.activeClipboardId = null"
    />

    <template v-else>
      <div class="flex-1 min-h-0 overflow-auto p-2.5 bg-app-editor border border-border rounded-[var(--radius)] select-text">
        <pre
          class="m-0 text-[12px] leading-[19px] text-foreground"
          :class="[
            item.format === 'code' ? 'font-mono' : 'font-sans',
            wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
          ]"
        >{{ item.content }}</pre>
      </div>

      <div class="shrink-0 pt-2 mt-2 border-t border-border flex items-center justify-between gap-1.5 flex-wrap">
        <div class="flex items-center gap-1">
          <QdButton variant="secondary" size="sm" @click="saveAsNote">
            <FileText class="w-3.5 h-3.5" />
            <span>转为笔记</span>
          </QdButton>
          <QdButton variant="secondary" size="sm" @click="convertToTodo">
            <ListTodo class="w-3.5 h-3.5" />
            <span>转为待办</span>
          </QdButton>
        </div>
        <div class="flex items-center gap-1">
          <QdButton variant="ghost" size="icon" :title="item.pinned ? '取消收藏' : '收藏'" @click="dataStore.togglePinClipboardItem(item.id)">
            <Star class="w-3.5 h-3.5" :class="item.pinned ? 'text-warning' : 'text-muted-foreground'" :fill="item.pinned ? 'currentColor' : 'none'" />
          </QdButton>
          <QdButton variant="ghost" size="icon" title="删除" @click="removeItem">
            <Trash2 class="w-3.5 h-3.5 text-destructive" />
          </QdButton>
          <QdButton variant="primary" size="sm" @click="handleCopy">
            <Copy class="w-3.5 h-3.5" />
            <span>复制</span>
          </QdButton>
        </div>
      </div>
    </template>
  </div>
</template>
