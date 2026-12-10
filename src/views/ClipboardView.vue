<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Check,
  Star,
  Trash2,
  Maximize2,
  Link2,
  Code,
  Pause,
  Play,
  MoreHorizontal,
  ClipboardPlus,
} from 'lucide-vue-next'
import MasterDetailShell from '@/components/common/MasterDetailShell.vue'
import PageHeader from '@/components/common/PageHeader.vue'
import FilterMenu from '@/components/common/FilterMenu.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import ClipboardDetailView from '@/views/ClipboardDetailView.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import QdContextMenu, { type ContextActionItem } from '@/components/ui/QdContextMenu.vue'
import { splitTextToTodos } from '@/utils/taskSplitter'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { formatRelativeTime } from '@/utils/dateUtils'
import { nativeBridge } from '@/services/bridge'
import { cn } from '@/utils/cn'

const appStore = useAppStore()
const dataStore = useDataStore()

const query = ref('')
const filter = ref<'all' | 'pinned'>('all')
const selectedIndex = ref(0)
const copiedId = ref<string | null>(null)
const clearConfirmOpen = ref(false)
const clearIncludePinned = ref(false)

const filterOptions = [
  { id: 'all', label: '全部' },
  { id: 'pinned', label: '仅收藏' },
]

const hasDetail = computed(() => Boolean(appStore.activeClipboardId))

const filteredItems = computed(() => {
  let list = dataStore.sortedClipboardItems
  if (filter.value === 'pinned') {
    list = list.filter((i) => i.pinned)
  }
  const q = query.value.trim().toLowerCase()
  if (!q) return list
  return list.filter((i) => i.content.toLowerCase().includes(q))
})

const moreItems: DropdownActionItem[] = [
  { id: 'capture_now', label: '读取当前剪贴板' },
  { id: 'settings', label: '剪贴板设置', dividerBefore: true },
  { id: 'clear', label: '清空记录', destructive: true, dividerBefore: true },
]

function enableWithConsent() {
  dataStore.updateSettings({ clipboardConsentGiven: true, clipboardEnabled: true })
  appStore.showToast('已开启剪贴板记录')
}

function toggleListening() {
  if (!dataStore.settings.clipboardConsentGiven) {
    enableWithConsent()
    return
  }
  const next = !dataStore.settings.clipboardEnabled
  dataStore.updateSettings({ clipboardEnabled: next })
  appStore.showToast(next ? '已开启' : '已暂停')
}

async function handleCopyRow(id: string) {
  const ok = await dataStore.copyClipboardItem(id)
  if (ok) {
    copiedId.value = id
    appStore.showToast('已复制', { duration: 1500 })
    setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null
    }, 1400)
  } else {
    appStore.showToast('复制失败', { variant: 'destructive' })
  }
}

function handlePin(id: string) {
  const res = dataStore.togglePinClipboardItem(id)
  if (!res.ok && res.error) {
    appStore.showToast(res.error, { variant: 'warning' })
  }
}

async function handleMoreMenu(id: string) {
  if (id === 'capture_now') {
    const text = await nativeBridge.readClipboardText()
    if (!text) {
      appStore.showToast('当前剪贴板为空', { variant: 'info' })
      return
    }
    const res = dataStore.captureClipboardText(text, '手动读取', { bypassEnabledCheck: true })
    if (res.status === 'skipped_oversize') {
      appStore.showToast('内容过大，未记录', { variant: 'warning' })
    } else if (res.status === 'added' || res.status === 'updated') {
      appStore.showToast('已读取')
    }
  } else if (id === 'settings') {
    appStore.openSettings('clipboard')
  } else if (id === 'clear') {
    clearIncludePinned.value = false
    clearConfirmOpen.value = true
  }
}

function onListKeydown(e: KeyboardEvent) {
  if (filteredItems.value.length === 0) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    selectedIndex.value = Math.min(filteredItems.value.length - 1, selectedIndex.value + 1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    selectedIndex.value = Math.max(0, selectedIndex.value - 1)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const item = filteredItems.value[selectedIndex.value]
    if (item) void handleCopyRow(item.id)
  }
}

function confirmClear() {
  dataStore.clearClipboardHistory(clearIncludePinned.value)
  appStore.showToast('已清空')
}

function clipboardContextItems(item: { pinned: boolean }): ContextActionItem[] {
  return [
    { id: 'copy', label: '复制内容' },
    { id: 'detail', label: '查看全文' },
    { id: 'pin', label: item.pinned ? '取消收藏' : '收藏', dividerBefore: true },
    { id: 'to_note', label: '转为笔记' },
    { id: 'to_todo', label: '转为待办' },
    { id: 'delete', label: '删除', destructive: true, dividerBefore: true },
  ]
}

async function handleClipboardContext(item: { id: string; content: string }, actionId: string) {
  if (actionId === 'copy') {
    await handleCopyRow(item.id)
  } else if (actionId === 'detail') {
    appStore.openClipboardDetail(item.id)
  } else if (actionId === 'pin') {
    handlePin(item.id)
  } else if (actionId === 'to_note') {
    const note = dataStore.createNote(item.content)
    appStore.showToast('已转为笔记')
    appStore.openNoteEditor(note.id)
  } else if (actionId === 'to_todo') {
    const split = splitTextToTodos(item.content)
    if (split.candidates.length > 1) {
      appStore.openBatchTodoPreview(item.content, split)
    } else {
      dataStore.createTask({ title: item.content.slice(0, 120) })
      appStore.showToast('已转为待办')
    }
  } else if (actionId === 'delete') {
    dataStore.deleteClipboardItem(item.id)
  }
}
</script>

<template>
  <MasterDetailShell
    :has-detail="hasDetail"
    empty-text="选择左侧剪贴板条目查看完整内容"
  >
    <template #list="{ isSidebar }">
      <div class="flex-1 min-h-0 flex flex-col" @keydown="onListKeydown">
        <PageHeader title="剪贴板" :subtitle="`${dataStore.normalClipboardCount}/${dataStore.settings.clipboardHistoryLimit}`">
          <template #actions>
            <QdButton
              variant="ghost"
              size="sm"
              :class="dataStore.settings.clipboardEnabled ? 'text-success' : 'text-muted-foreground'"
              @click="toggleListening"
            >
              <Pause v-if="dataStore.settings.clipboardEnabled" class="w-3.5 h-3.5" :stroke-width="1.75" />
              <Play v-else class="w-3.5 h-3.5" :stroke-width="1.75" />
              <span v-if="!isSidebar">{{ dataStore.settings.clipboardEnabled ? '记录中' : '已暂停' }}</span>
            </QdButton>
            <QdDropdown :items="moreItems" @select="handleMoreMenu">
              <QdButton variant="ghost" size="icon" title="更多" aria-label="更多">
                <MoreHorizontal class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
              </QdButton>
            </QdDropdown>
          </template>
        </PageHeader>

        <div
          v-if="!dataStore.settings.clipboardConsentGiven && !isSidebar"
          class="shrink-0 mb-2 p-2.5 bg-card border border-border rounded-[var(--radius)] space-y-1.5"
        >
          <p class="text-[12px] leading-[18px] text-foreground font-medium">
            开启剪贴板历史
          </p>
          <p class="text-[11px] leading-[16px] text-muted-foreground">
            开启后将自动记录复制的文本，可随时暂停或清空。
          </p>
          <div class="flex items-center gap-1.5 pt-0.5">
            <QdButton variant="primary" size="sm" @click="enableWithConsent">开启</QdButton>
            <QdButton
              variant="ghost"
              size="sm"
              @click="dataStore.updateSettings({ clipboardConsentGiven: true, clipboardEnabled: false })"
            >
              暂不开启
            </QdButton>
          </div>
        </div>

        <div class="shrink-0 mb-2 flex items-center gap-1.5">
          <div class="flex-1 min-w-0">
            <QdInput v-model="query" placeholder="搜索剪贴板…" aria-label="搜索剪贴板" class="h-7 text-[12px]" />
          </div>
          <FilterMenu v-if="!isSidebar" v-model="filter" :options="filterOptions" />
        </div>

        <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">
          <EmptyErrorState
            v-if="filteredItems.length === 0 && query"
            message="没有匹配的记录"
            action-label="清除搜索"
            @action="query = ''"
          />
          <EmptyErrorState
            v-else-if="filteredItems.length === 0"
            :message="dataStore.settings.clipboardEnabled ? '暂无剪贴板记录' : '剪贴板记录已暂停'"
            action-label="读取当前剪贴板"
            @action="handleMoreMenu('capture_now')"
          />

          <div v-else class="space-y-1">
            <QdContextMenu
              v-for="(item, idx) in filteredItems"
              :key="item.id"
              :items="clipboardContextItems(item)"
              @select="handleClipboardContext(item, $event)"
            >
              <div
                role="button"
                tabindex="0"
                :class="
                  cn(
                    'group px-3 py-2 flex items-center gap-2.5 rounded-[var(--radius)] transition-colors cursor-pointer',
                    appStore.activeClipboardId === item.id || idx === selectedIndex
                      ? 'bg-accent/60'
                      : 'hover:bg-muted/70'
                  )
                "
                @click="selectedIndex = idx; handleCopyRow(item.id)"
              >
                <Link2 v-if="item.format === 'url'" class="w-4 h-4 text-info shrink-0" :stroke-width="1.75" />
                <Code v-else-if="item.format === 'code'" class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
                <ClipboardPlus v-else class="w-4 h-4 text-muted-foreground shrink-0" :stroke-width="1.75" />

                <div class="flex-1 min-w-0">
                  <p class="text-[14px] leading-[21px] text-foreground line-clamp-2 break-all">
                    {{ item.content }}
                  </p>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                  <Check v-if="copiedId === item.id" class="w-4 h-4 text-success" :stroke-width="2.25" />
                  <span v-else class="text-[12px] text-muted-foreground tabular-nums">
                    {{ formatRelativeTime(item.lastUsedAt) }}
                  </span>

                  <div class="flex items-center gap-0.5" @click.stop>
                    <button
                      type="button"
                      :aria-label="item.pinned ? '取消收藏' : '收藏'"
                      :title="item.pinned ? '取消收藏' : '收藏'"
                      class="w-7 h-7 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
                      :class="item.pinned ? 'opacity-100 text-warning' : 'opacity-0 group-hover:opacity-100 text-muted-foreground'"
                      @click="handlePin(item.id)"
                    >
                      <Star class="w-4 h-4" :fill="item.pinned ? 'currentColor' : 'none'" :stroke-width="1.75" />
                    </button>
                    <button
                      type="button"
                      aria-label="查看详情"
                      title="查看详情"
                      class="opacity-0 group-hover:opacity-100 w-7 h-7 rounded flex items-center justify-center hover:bg-secondary text-muted-foreground cursor-pointer"
                      @click="appStore.openClipboardDetail(item.id)"
                    >
                      <Maximize2 class="w-3.5 h-3.5" :stroke-width="1.75" />
                    </button>
                    <button
                      v-if="!isSidebar"
                      type="button"
                      aria-label="删除"
                      title="删除"
                      class="opacity-0 group-hover:opacity-100 w-7 h-7 rounded flex items-center justify-center hover:bg-secondary text-destructive cursor-pointer"
                      @click="dataStore.deleteClipboardItem(item.id)"
                    >
                      <Trash2 class="w-3.5 h-3.5" :stroke-width="1.75" />
                    </button>
                  </div>
                </div>
              </div>
            </QdContextMenu>
          </div>
        </div>

        <ConfirmDialog
          v-model:open="clearConfirmOpen"
          title="清空剪贴板记录"
          description="清空后不可恢复，是否同时清除已收藏内容？"
          confirm-label="清空"
          destructive
          @confirm="confirmClear"
        >
          <label class="flex items-center gap-2 text-[12px] text-foreground cursor-pointer">
            <input v-model="clearIncludePinned" type="checkbox" class="accent-[var(--primary)]" />
            <span>同时清空 {{ dataStore.pinnedClipboardCount }} 条收藏记录</span>
          </label>
        </ConfirmDialog>
      </div>
    </template>

    <template #detail="{ collapsed, canCollapse, toggleSidebar }">
      <ClipboardDetailView
        :embedded="canCollapse"
        :sidebar-collapsed="collapsed"
        @toggle-sidebar="toggleSidebar"
      />
    </template>
  </MasterDetailShell>
</template>
