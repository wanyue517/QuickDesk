<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  Search,
  Plus,
  Sparkles,
  Pin,
  PinOff,
  Minus,
  Square,
  Copy,
  Feather,
  ArrowDownCircle,
} from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { isTauriRuntime, nativeBridge } from '@/services/bridge'
import { availableUpdate } from '@/services/updater'
import { NOTE_TEMPLATES } from '@/utils/markdown'

const appStore = useAppStore()
const dataStore = useDataStore()

const isPinned = computed(() => dataStore.settings.alwaysOnTop)
const isMaximized = ref(false)
const maximizePending = ref(false)
const isNative = isTauriRuntime()
let maximizeRevision = 0

async function refreshMaximized() {
  if (!isNative) return
  const revision = ++maximizeRevision
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    const maximized = await getCurrentWindow().isMaximized()
    if (revision === maximizeRevision) isMaximized.value = maximized
  } catch {
    // Ignore transient native window state errors during resize or shutdown.
  }
}

async function toggleMaximize() {
  if (!isNative || maximizePending.value) return
  maximizePending.value = true
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    await getCurrentWindow().toggleMaximize()
    await refreshMaximized()
  } catch {
    appStore.showToast('窗口大小切换失败，请重试', { variant: 'destructive' })
  } finally {
    maximizePending.value = false
  }
}

onMounted(() => {
  window.addEventListener('resize', refreshMaximized)
  window.addEventListener('focus', refreshMaximized)
  void refreshMaximized()
})
onBeforeUnmount(() => {
  ++maximizeRevision
  window.removeEventListener('resize', refreshMaximized)
  window.removeEventListener('focus', refreshMaximized)
})

const newItems: DropdownActionItem[] = [
  { id: 'note', label: '新建笔记', shortcut: 'Ctrl+N' },
  { id: 'todo', label: '新建待办' },
  { id: 'reminder', label: '新建提醒' },
  { id: 'calendar', label: '新建日历记事' },
  { id: 'tpl_code', label: '代码片段', dividerBefore: true },
  { id: 'tpl_link', label: '链接收藏' },
  { id: 'tpl_meeting', label: '会议记录' },
  { id: 'tpl_decision', label: '决策记录' },
]

function handleNewSelect(id: string) {
  if (id === 'note') {
    const note = dataStore.createNote('')
    appStore.openNoteEditor(note.id)
  } else if (id === 'todo') {
    appStore.navigateTab('todos')
  } else if (id === 'reminder') {
    appStore.openReminderForm()
  } else if (id === 'calendar') {
    const entry = dataStore.createCalendarEntry({ localDate: appStore.activeCalendarDate })
    appStore.openCalendarEntryEditor(entry.id, entry.localDate)
  } else if (id.startsWith('tpl_')) {
    const tplId = id.replace('tpl_', '')
    const tpl = NOTE_TEMPLATES.find((t) => t.id === tplId)
    if (tpl) {
      const note = dataStore.createNote(tpl.markdown, tpl.title)
      appStore.openNoteEditor(note.id)
    }
  }
}

async function togglePin() {
  const next = !isPinned.value
  const applied = await nativeBridge.setAlwaysOnTop(next)
  dataStore.updateSettings({ alwaysOnTop: applied })
  appStore.showToast(applied ? '已置顶' : '已取消置顶', { duration: 1600 })
}

async function handleHide() {
  if (!dataStore.settings.closeToTrayNotified) {
    dataStore.updateSettings({ closeToTrayNotified: true })
    appStore.showToast('已最小化至系统托盘', { duration: 2500 })
  }
  await nativeBridge.hideWindow()
}

function handleAiClick() {
  if (appStore.aiPanelOpen) {
    appStore.closeAiPanel()
  } else {
    appStore.openAiPanel({
      mode: 'global',
      label: '',
      text: '',
    })
  }
}

function onTitleBarMouseDown(e: MouseEvent) {
  if ((e.target as HTMLElement).closest('button, input, [role="menuitem"]')) return
  void nativeBridge.startDragging()
}
</script>

<template>
  <header
    data-tauri-drag-region
    class="h-[var(--app-titlebar-height)] shrink-0 flex items-center justify-between px-3 bg-background border-b border-border select-none"
    @mousedown="onTitleBarMouseDown"
  >
    <div data-tauri-drag-region class="flex items-center gap-2 min-w-0">
      <Feather class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
      <span class="text-[12px] leading-[17px] font-semibold tracking-tight text-foreground truncate">
        QuickDesk
      </span>
      <span
        v-if="dataStore.dueReminders.length > 0"
        class="inline-flex items-center px-1.5 py-0 text-[11px] leading-[16px] rounded-full bg-warning/15 text-warning font-medium tabular-nums cursor-pointer"
        @click="appStore.navigateTab('reminders')"
      >
        {{ dataStore.dueReminders.length }} 条待处理提醒
      </span>
      <button
        v-if="availableUpdate"
        type="button"
        class="inline-flex items-center gap-1 px-1.5 py-0 text-[11px] leading-[16px] rounded-full bg-accent text-accent-foreground font-medium cursor-pointer hover:opacity-90"
        @click="appStore.openSettings('about')"
      >
        <ArrowDownCircle class="w-3 h-3" :stroke-width="1.75" />
        <span>新版本 v{{ availableUpdate.version }}</span>
      </button>
    </div>

    <div class="flex items-center gap-0.5">
      <QdTooltip content="搜索 (Ctrl+K)">
        <QdButton
          variant="ghost"
          size="icon"
          aria-label="搜索"
          @click="appStore.searchOpen = true"
        >
          <Search class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </QdTooltip>

      <QdDropdown :items="newItems" align="end" @select="handleNewSelect">
        <QdButton
          variant="ghost"
          size="icon"
          title="新建"
          aria-label="新建"
        >
          <Plus class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </QdDropdown>

      <QdTooltip :content="appStore.aiPanelOpen ? '收起 AI 助手' : 'AI 助手'">
        <QdButton
          variant="ghost"
          size="icon"
          :class="appStore.aiPanelOpen ? 'bg-accent text-accent-foreground' : ''"
          aria-label="AI 助手"
          @click="handleAiClick"
        >
          <Sparkles class="w-4 h-4" :class="appStore.aiPanelOpen ? 'text-accent-foreground' : 'text-muted-foreground'" :stroke-width="1.75" />
        </QdButton>
      </QdTooltip>

      <QdTooltip :content="isPinned ? '取消置顶' : '窗口置顶'">
        <QdButton
          variant="ghost"
          size="icon"
          :class="isPinned ? 'bg-accent text-accent-foreground' : ''"
          aria-label="窗口置顶"
          @click="togglePin"
        >
          <Pin v-if="isPinned" class="w-4 h-4 text-accent-foreground" :stroke-width="1.75" />
          <PinOff v-else class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </QdTooltip>

      <QdTooltip content="最小化">
        <QdButton
          variant="ghost"
          size="icon"
          aria-label="最小化"
          @click="handleHide"
        >
          <Minus class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </QdTooltip>

      <QdTooltip v-if="isNative" :content="isMaximized ? '还原窗口' : '最大化'">
        <QdButton
          variant="ghost"
          size="icon"
          :aria-label="isMaximized ? '还原窗口' : '最大化'"
          :disabled="maximizePending"
          @click="toggleMaximize"
        >
          <Copy v-if="isMaximized" class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
          <Square v-else class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </QdTooltip>
    </div>
  </header>
</template>
