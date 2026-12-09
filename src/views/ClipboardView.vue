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
import PageHeader from '@/components/common/PageHeader.vue'
import FilterMenu from '@/components/common/FilterMenu.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { formatRelativeTime } from '@/utils/dateUtils'
import { nativeBridge } from '@/services/bridge'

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
  { id: 'capture_now', label: '读取当前系统剪贴板' },
  { id: 'settings', label: '剪贴板设置', dividerBefore: true },
  { id: 'clear', label: '清空历史记录', destructive: true, dividerBefore: true },
]

function enableWithConsent() {
  dataStore.updateSettings({ clipboardConsentGiven: true, clipboardEnabled: true })
  appStore.showToast('已开启剪贴板变化监听')
}

function toggleListening() {
  if (!dataStore.settings.clipboardConsentGiven) {
    enableWithConsent()
    return
  }
  const next = !dataStore.settings.clipboardEnabled
  dataStore.updateSettings({ clipboardEnabled: next })
  appStore.showToast(next ? '已恢复剪贴板监听' : '已暂停监听（现有历史已保留）')
}

async function handleCopyRow(id: string) {
  const ok = await dataStore.copyClipboardItem(id)
  if (ok) {
    copiedId.value = id
    appStore.showToast('已复制到剪贴板', { duration: 1600 })
    setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null
    }, 1400)
  } else {
    appStore.showToast('写入系统剪贴板失败', { variant: 'destructive' })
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
      appStore.showToast('未读取到文本剪贴板内容', { variant: 'info' })
      return
    }
    const res = dataStore.captureClipboardText(text, '手动读取', { bypassEnabledCheck: true })
    if (res.status === 'skipped_oversize') {
      appStore.showToast('文本超过 256KiB 上限，已跳过', { variant: 'warning' })
    } else if (res.status === 'added' || res.status === 'updated') {
      appStore.showToast('已记录当前剪贴板文本')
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
  appStore.showToast(clearIncludePinned.value ? '已清空全部剪贴板记录' : '已清空普通历史（收藏已保留）')
}
</script>

<template>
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
          <span>{{ dataStore.settings.clipboardEnabled ? '监听中' : '已暂停' }}</span>
        </QdButton>
        <QdDropdown :items="moreItems" @select="handleMoreMenu">
          <QdButton variant="ghost" size="icon" title="更多操作" aria-label="剪贴板更多操作">
            <MoreHorizontal class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
          </QdButton>
        </QdDropdown>
      </template>
    </PageHeader>

    <!-- First-time privacy consent (PRD F07) -->
    <div
      v-if="!dataStore.settings.clipboardConsentGiven"
      class="shrink-0 mb-2 p-2.5 bg-card border border-border rounded-[var(--radius)] space-y-1.5"
    >
      <p class="text-[12px] leading-[18px] text-foreground font-medium">
        开启剪贴板历史监听？
      </p>
      <p class="text-[11px] leading-[16px] text-muted-foreground">
        仅本地监听系统剪贴板文本变化（不上传、不默认进入 AI），请注意复制密码等敏感内容时可随时暂停或排除应用。
      </p>
      <div class="flex items-center gap-1.5 pt-0.5">
        <QdButton variant="primary" size="sm" @click="enableWithConsent">开启监听</QdButton>
        <QdButton
          variant="ghost"
          size="sm"
          @click="dataStore.updateSettings({ clipboardConsentGiven: true, clipboardEnabled: false })"
        >
          暂不开启
        </QdButton>
      </div>
    </div>

    <!-- Search + Filter Row -->
    <div class="shrink-0 mb-2 flex items-center gap-1.5">
      <div class="flex-1 min-w-0">
        <QdInput v-model="query" placeholder="搜索剪贴板历史…" aria-label="搜索剪贴板历史" class="h-7 text-[12px]" />
      </div>
      <FilterMenu v-model="filter" :options="filterOptions" />
    </div>

    <!-- Clipboard Rows -->
    <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">
      <EmptyErrorState
        v-if="filteredItems.length === 0 && query"
        message="未找到匹配的剪贴板记录"
        action-label="清除搜索"
        @action="query = ''"
      />
      <EmptyErrorState
        v-else-if="filteredItems.length === 0"
        :message="dataStore.settings.clipboardEnabled ? '复制文本后将自动记录在这里，也可手动读取当前剪贴板' : '剪贴板监听已暂停，开启后自动记录变化'"
        action-label="读取当前剪贴板"
        @action="handleMoreMenu('capture_now')"
      />

      <div v-else class="divide-y divide-border/50">
        <div
          v-for="(item, idx) in filteredItems"
          :key="item.id"
          role="button"
          tabindex="0"
          class="group py-1.5 px-2 flex items-center gap-2 rounded-[var(--radius)] transition-colors cursor-pointer"
          :class="idx === selectedIndex ? 'bg-accent/60' : 'hover:bg-muted/70'"
          @click="selectedIndex = idx; handleCopyRow(item.id)"
        >
          <Link2 v-if="item.format === 'url'" class="w-3.5 h-3.5 text-info shrink-0" :stroke-width="1.75" />
          <Code v-else-if="item.format === 'code'" class="w-3.5 h-3.5 text-primary shrink-0" :stroke-width="1.75" />
          <ClipboardPlus v-else class="w-3.5 h-3.5 text-muted-foreground shrink-0" :stroke-width="1.75" />

          <div class="flex-1 min-w-0">
            <p class="text-[12px] leading-[17px] text-foreground line-clamp-2 break-all">
              {{ item.content }}
            </p>
          </div>

          <div class="flex items-center gap-1 shrink-0">
            <Check v-if="copiedId === item.id" class="w-3.5 h-3.5 text-success" :stroke-width="2.25" />
            <span v-else class="text-[11px] text-muted-foreground tabular-nums">
              {{ formatRelativeTime(item.lastUsedAt) }}
            </span>

            <!-- Hover actions without bubbling to copy -->
            <div class="flex items-center gap-0.5" @click.stop>
              <button
                type="button"
                :aria-label="item.pinned ? '取消收藏' : '收藏'"
                :title="item.pinned ? '取消收藏' : '收藏'"
                class="w-6 h-6 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
                :class="item.pinned ? 'opacity-100 text-warning' : 'opacity-0 group-hover:opacity-100 text-muted-foreground'"
                @click="handlePin(item.id)"
              >
                <Star class="w-3.5 h-3.5" :fill="item.pinned ? 'currentColor' : 'none'" :stroke-width="1.75" />
              </button>
              <button
                type="button"
                aria-label="查看全文"
                title="查看全文"
                class="opacity-0 group-hover:opacity-100 w-6 h-6 rounded flex items-center justify-center hover:bg-secondary text-muted-foreground cursor-pointer"
                @click="appStore.openClipboardDetail(item.id)"
              >
                <Maximize2 class="w-3 h-3" :stroke-width="1.75" />
              </button>
              <button
                type="button"
                aria-label="删除"
                title="删除"
                class="opacity-0 group-hover:opacity-100 w-6 h-6 rounded flex items-center justify-center hover:bg-secondary text-destructive cursor-pointer"
                @click="dataStore.deleteClipboardItem(item.id)"
              >
                <Trash2 class="w-3 h-3" :stroke-width="1.75" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="clearConfirmOpen"
      title="清空剪贴板历史"
      description="清空后不可恢复，请选择是否同时清除已收藏条目："
      confirm-label="确认清空"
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
