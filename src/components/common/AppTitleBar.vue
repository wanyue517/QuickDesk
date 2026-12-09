<script setup lang="ts">
import { computed } from 'vue'
import {
  Search,
  Plus,
  Sparkles,
  Pin,
  PinOff,
  Minus,
  Feather,
  PanelLeft,
  ArrowDownCircle,
} from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { nativeBridge } from '@/services/bridge'
import { availableUpdate } from '@/services/updater'
import { NOTE_TEMPLATES } from '@/utils/markdown'

const props = withDefaults(
  defineProps<{
    secondarySidebarOpen?: boolean
  }>(),
  {
    secondarySidebarOpen: true,
  }
)

const emit = defineEmits<{
  toggleSecondarySidebar: []
}>()

const appStore = useAppStore()
const dataStore = useDataStore()

const isPinned = computed(() => dataStore.settings.alwaysOnTop)

const newItems: DropdownActionItem[] = [
  { id: 'note', label: '新建笔记', shortcut: 'Ctrl+N' },
  { id: 'todo', label: '新建待办' },
  { id: 'reminder', label: '新建提醒' },
  { id: 'calendar', label: '今日记事' },
  { id: 'tpl_code', label: '模板：代码片段', dividerBefore: true },
  { id: 'tpl_link', label: '模板：链接收藏' },
  { id: 'tpl_meeting', label: '模板：会议记录' },
  { id: 'tpl_decision', label: '模板：决策记录' },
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
  appStore.showToast(applied ? '窗口已置顶' : '已取消置顶', { duration: 1800 })
}

async function handleHide() {
  if (!dataStore.settings.closeToTrayNotified) {
    dataStore.updateSettings({ closeToTrayNotified: true })
    appStore.showToast('关闭窗口将隐藏到托盘，可在托盘菜单退出', { duration: 3500 })
  }
  await nativeBridge.hideWindow()
}

function handleAiClick() {
  if (appStore.aiPanelOpen) {
    appStore.closeAiPanel()
  } else {
    // Global AI mode from title bar has NO context by default (PRD F09)
    appStore.openAiPanel({
      mode: 'global',
      label: '无上下文',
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
    class="h-[var(--app-titlebar-height)] shrink-0 flex items-center justify-between px-2.5 bg-background border-b border-border select-none"
    @mousedown="onTitleBarMouseDown"
  >
    <!-- Left: Logo 16px + App Name 12/600 -->
    <div data-tauri-drag-region class="flex items-center gap-1.5 min-w-0">
      <Feather class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
      <span class="text-[12px] leading-[17px] font-semibold tracking-tight text-foreground truncate">
        QuickDesk
      </span>
      <span
        v-if="dataStore.dueReminders.length > 0"
        class="inline-flex items-center px-1.5 py-0 text-[11px] leading-[16px] rounded-full bg-warning/15 text-warning font-medium tabular-nums cursor-pointer"
        title="查看已到期提醒"
        @click="appStore.navigateTab('reminders')"
      >
        {{ dataStore.dueReminders.length }} 到期
      </span>
      <button
        v-if="availableUpdate"
        type="button"
        class="inline-flex items-center gap-1 px-1.5 py-0 text-[11px] leading-[16px] rounded-full bg-accent text-accent-foreground font-medium cursor-pointer hover:opacity-90"
        :title="`发现新版本 v${availableUpdate.version}，点击前往更新`"
        @click="appStore.openSettings('about')"
      >
        <ArrowDownCircle class="w-3 h-3" :stroke-width="1.75" />
        <span>v{{ availableUpdate.version }} 可更新</span>
      </button>
    </div>

    <!-- Right: icon actions (28x28 hit targets) -->
    <div class="flex items-center gap-0.5">
      <QdTooltip :content="props.secondarySidebarOpen ? '收起笔记侧栏' : '展开笔记侧栏'">
        <QdButton
          variant="ghost"
          size="icon"
          :class="props.secondarySidebarOpen ? 'bg-accent/60 text-accent-foreground' : ''"
          aria-label="切换笔记侧栏"
          @click="emit('toggleSecondarySidebar')"
        >
          <PanelLeft class="w-4 h-4" :class="props.secondarySidebarOpen ? 'text-accent-foreground' : 'text-muted-foreground'" :stroke-width="1.75" />
        </QdButton>
      </QdTooltip>
      <QdTooltip content="全局搜索 (Ctrl+K)">
        <QdButton
          variant="ghost"
          size="icon"
          aria-label="全局搜索"
          @click="appStore.searchOpen = true"
        >
          <Search class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </QdTooltip>

      <QdDropdown :items="newItems" align="end" @select="handleNewSelect">
        <QdButton
          variant="ghost"
          size="icon"
          title="新建记录"
          aria-label="新建记录"
        >
          <Plus class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </QdDropdown>

      <QdTooltip :content="appStore.aiPanelOpen ? '收起 AI 助手' : '打开 AI 助手 (Ctrl+Alt+A)'">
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

      <QdTooltip :content="isPinned ? '取消窗口置顶' : '窗口置顶'">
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

      <QdTooltip content="隐藏窗口 (Esc)">
        <QdButton
          variant="ghost"
          size="icon"
          aria-label="隐藏窗口"
          @click="handleHide"
        >
          <Minus class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
        </QdButton>
      </QdTooltip>
    </div>
  </header>
</template>
