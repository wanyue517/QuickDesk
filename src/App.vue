<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { TooltipProvider } from 'reka-ui'
import { Loader2 } from 'lucide-vue-next'

import AppTitleBar from '@/components/common/AppTitleBar.vue'
import NavRail from '@/components/common/NavRail.vue'
import SecondarySidebar from '@/components/common/SecondarySidebar.vue'
import ToastHost from '@/components/common/ToastHost.vue'
import DropOverlay from '@/components/common/DropOverlay.vue'
import GlobalSearchOverlay from '@/components/common/GlobalSearchOverlay.vue'
import AiPanel from '@/components/common/AiPanel.vue'
import FirstRunOverlay from '@/components/common/FirstRunOverlay.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'

import HomeView from '@/views/HomeView.vue'
import NotesListView from '@/views/NotesListView.vue'
import NoteEditorView from '@/views/NoteEditorView.vue'
import TodoListView from '@/views/TodoListView.vue'
import TodoDetailView from '@/views/TodoDetailView.vue'
import BatchTodoPreview from '@/views/BatchTodoPreview.vue'
import RemindersListView from '@/views/RemindersListView.vue'
import ReminderFormView from '@/views/ReminderFormView.vue'
import CalendarView from '@/views/CalendarView.vue'
import CalendarEntryEditorView from '@/views/CalendarEntryEditorView.vue'
import CalendarBatchView from '@/views/CalendarBatchView.vue'
import ClipboardView from '@/views/ClipboardView.vue'
import ClipboardDetailView from '@/views/ClipboardDetailView.vue'
import SettingsView from '@/views/SettingsView.vue'
import ArchiveTrashView from '@/views/ArchiveTrashView.vue'

import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { isImeComposing } from '@/utils/ime'
import { isTauriRuntime, nativeBridge } from '@/services/bridge'
import { checkForAppUpdate } from '@/services/updater'

const appStore = useAppStore()
const dataStore = useDataStore()

const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 800)
const secondarySidebarOpen = ref(true)
let dragLeaveTimer: ReturnType<typeof setTimeout> | null = null
let reminderInterval: ReturnType<typeof setInterval> | null = null
const unlistenFns: Array<() => void> = []

function onResize() {
  viewportWidth.value = window.innerWidth
}

function onGlobalKeydown(e: KeyboardEvent) {
  if (isImeComposing(e)) return

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    appStore.searchOpen = !appStore.searchOpen
    return
  }

  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
    const tabMap: Record<string, 'home' | 'notes' | 'todos' | 'reminders' | 'calendar' | 'clipboard'> = {
      '1': 'home',
      '2': 'notes',
      '3': 'todos',
      '4': 'reminders',
      '5': 'calendar',
      '6': 'clipboard',
    }
    if (tabMap[e.key]) {
      e.preventDefault()
      appStore.navigateTab(tabMap[e.key])
      return
    }
    if (e.key.toLowerCase() === 'n') {
      e.preventDefault()
      if (appStore.activeTab === 'reminders') {
        appStore.openReminderForm()
      } else if (appStore.activeTab === 'calendar') {
        const entry = dataStore.createCalendarEntry({ localDate: appStore.activeCalendarDate })
        appStore.openCalendarEntryEditor(entry.id, entry.localDate)
      } else if (appStore.activeTab === 'todos') {
        appStore.navigateTab('todos')
      } else {
        const note = dataStore.createNote('')
        appStore.openNoteEditor(note.id)
      }
      return
    }
  }

  if (e.key === 'Escape') {
    if (appStore.searchOpen) {
      e.preventDefault()
      appStore.searchOpen = false
      return
    }
    if (appStore.dropOverlayOpen) {
      e.preventDefault()
      appStore.dropOverlayOpen = false
      if (dragLeaveTimer) clearTimeout(dragLeaveTimer)
      return
    }
    if (appStore.aiPanelOpen) {
      e.preventDefault()
      appStore.closeAiPanel()
      return
    }
    // Only hide window if no dialog is open
    if (!document.querySelector('[role="dialog"]')) {
      void nativeBridge.hideWindow()
    }
  }
}

function hasTextDragPayload(e: DragEvent): boolean {
  const types = Array.from(e.dataTransfer?.types || [])
  return (
    types.includes('text/plain') ||
    types.includes('text/html') ||
    types.includes('text/uri-list') ||
    types.includes('Text')
  )
}

function onWindowDragEnter(e: DragEvent) {
  if (!hasTextDragPayload(e)) return
  e.preventDefault()
  if (dragLeaveTimer) {
    clearTimeout(dragLeaveTimer)
    dragLeaveTimer = null
  }
  appStore.dropOverlayOpen = true
}

function onWindowDragOver(e: DragEvent) {
  if (!hasTextDragPayload(e)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  if (dragLeaveTimer) {
    clearTimeout(dragLeaveTimer)
    dragLeaveTimer = null
  }
  if (!appStore.dropOverlayOpen) {
    appStore.dropOverlayOpen = true
  }
}

function onWindowDragLeave(e: DragEvent) {
  // Only close when cursor actually leaves the window bounds
  if (
    e.relatedTarget !== null &&
    e.clientX > 0 &&
    e.clientY > 0 &&
    e.clientX < window.innerWidth &&
    e.clientY < window.innerHeight
  ) {
    return
  }
  if (dragLeaveTimer) clearTimeout(dragLeaveTimer)
  dragLeaveTimer = setTimeout(() => {
    appStore.dropOverlayOpen = false
    dragLeaveTimer = null
  }, 120)
}

function onWindowDrop() {
  if (dragLeaveTimer) {
    clearTimeout(dragLeaveTimer)
    dragLeaveTimer = null
  }
  appStore.dropOverlayOpen = false
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    dataStore.checkOverdueReminders()
  }
}

async function setupTauriListeners() {
  if (!isTauriRuntime()) return
  try {
    const { listen } = await import('@tauri-apps/api/event')
    unlistenFns.push(
      await listen<string>('quickdesk://navigate', (event) => {
        const dest = event.payload
        if (dest === 'new_note') {
          const n = dataStore.createNote('')
          appStore.openNoteEditor(n.id)
        } else if (dest === 'new_reminder') {
          appStore.openReminderForm()
        } else if (dest === 'ai') {
          appStore.openAiPanel({ mode: 'global', label: '无上下文', text: '' })
        } else if (dest === 'settings') {
          appStore.openSettings()
        } else if (dest === 'clipboard') {
          appStore.navigateTab('clipboard')
        } else if (dest === 'todos') {
          appStore.navigateTab('todos')
        } else if (dest === 'home') {
          appStore.navigateTab('home')
        }
      })
    )

    unlistenFns.push(
      await listen<{ text: string; sourceHint?: string }>('quickdesk://clipboard-changed', (event) => {
        const res = dataStore.captureClipboardText(event.payload.text, event.payload.sourceHint ?? null)
        if (res.status === 'skipped_oversize') {
          appStore.showToast('剪贴板文本超过 256KiB 上限，已跳过记录', { variant: 'info', duration: 2500 })
        }
      })
    )

    unlistenFns.push(
      await listen<boolean>('quickdesk://toggle-clipboard', () => {
        dataStore.updateSettings({ clipboardEnabled: !dataStore.settings.clipboardEnabled })
      })
    )
  } catch {
    // ignore if listener setup unavailable
  }
}

onMounted(async () => {
  window.addEventListener('resize', onResize)
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('dragenter', onWindowDragEnter)
  window.addEventListener('dragover', onWindowDragOver)
  window.addEventListener('dragleave', onWindowDragLeave)
  window.addEventListener('drop', onWindowDrop)
  document.addEventListener('visibilitychange', onVisibilityChange)

  await dataStore.initialize()
  await setupTauriListeners()

  // Silent auto-check for updates on startup (non-blocking)
  void checkForAppUpdate(true).then((update) => {
    if (update) {
      appStore.showToast(`发现新版本 v${update.version}`, {
        variant: 'info',
        duration: 8000,
        action: {
          label: '立即更新',
          onClick: () => appStore.openSettings('about'),
        },
      })
    }
  })

  // Periodic reminder scheduler & sleep catch-up
  reminderInterval = setInterval(() => {
    dataStore.checkOverdueReminders()
  }, 15_000)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('dragenter', onWindowDragEnter)
  window.removeEventListener('dragover', onWindowDragOver)
  window.removeEventListener('dragleave', onWindowDragLeave)
  window.removeEventListener('drop', onWindowDrop)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (dragLeaveTimer) clearTimeout(dragLeaveTimer)
  if (reminderInterval) clearInterval(reminderInterval)
  unlistenFns.forEach((fn) => fn())
})
</script>

<template>
  <TooltipProvider :delay-duration="300">
    <div
      class="w-full h-full flex flex-col bg-background text-foreground overflow-hidden rounded-[var(--app-window-radius)] border border-border"
    >
      <!-- Top TitleBar (36px) -->
      <AppTitleBar
        :secondary-sidebar-open="secondarySidebarOpen"
        @toggle-secondary-sidebar="secondarySidebarOpen = !secondarySidebarOpen"
      />

      <!-- Body: Layer 1 NavRail (48px) + Layer 2 Notes Quick Switcher (208px) + Main Workspace + Optional AI Sidebar -->
      <div class="flex-1 min-h-0 flex relative overflow-hidden">
        <NavRail />
        <SecondarySidebar v-if="secondarySidebarOpen && appStore.currentPage !== 'U19'" />

        <!-- Single-focus Main Workspace -->
        <main class="flex-1 min-w-0 min-h-0 flex flex-col relative p-[var(--app-content-padding)] overflow-hidden">
          <!-- Loading / Fatal Init Error State (U22) -->
          <div v-if="dataStore.loading && !dataStore.initialized" class="flex-1 flex items-center justify-center gap-2 text-[12px] text-muted-foreground">
            <Loader2 class="w-4 h-4 animate-spin text-primary" />
            <span>正在加载本地数据…</span>
          </div>

          <EmptyErrorState
            v-else-if="dataStore.initError"
            variant="error"
            :message="`本地数据加载失败：${dataStore.initError}`"
            action-label="重试加载"
            @action="dataStore.initialize()"
          />

          <template v-else>
            <HomeView v-if="appStore.currentPage === 'U01'" />
            <NotesListView v-else-if="appStore.currentPage === 'U02'" />
            <NoteEditorView v-else-if="appStore.currentPage === 'U03'" />
            <TodoListView v-else-if="appStore.currentPage === 'U04'" />
            <TodoDetailView v-else-if="appStore.currentPage === 'U05'" />
            <BatchTodoPreview v-else-if="appStore.currentPage === 'U06'" />
            <RemindersListView v-else-if="appStore.currentPage === 'U07'" />
            <ReminderFormView v-else-if="appStore.currentPage === 'U08'" />
            <CalendarView v-else-if="appStore.currentPage === 'U10'" />
            <CalendarEntryEditorView v-else-if="appStore.currentPage === 'U11'" />
            <CalendarBatchView v-else-if="appStore.currentPage === 'U12'" />
            <ClipboardView v-else-if="appStore.currentPage === 'U13'" />
            <ClipboardDetailView v-else-if="appStore.currentPage === 'U14'" />
            <SettingsView v-else-if="appStore.currentPage === 'U19'" />
            <ArchiveTrashView v-else-if="appStore.currentPage === 'U21'" />
          </template>

          <!-- U15 Cross-App Drag-and-Drop Overlay -->
          <DropOverlay v-if="appStore.dropOverlayOpen" />
        </main>

        <!-- U17/U18 AI Sidebar: side-by-side when >= 960px, overlay when narrow (UI10) -->
        <template v-if="appStore.aiPanelOpen">
          <AiPanel v-if="viewportWidth >= 960" />
          <div
            v-else
            class="absolute inset-y-0 right-0 z-30 shadow-lg flex"
          >
            <AiPanel />
          </div>
        </template>
      </div>

      <!-- U16 Global Search / Command Overlay -->
      <GlobalSearchOverlay />

      <!-- U22 First Run Consent Overlay -->
      <FirstRunOverlay />

      <!-- Bottom Non-blocking Toast / Undo Host -->
      <ToastHost />
    </div>
  </TooltipProvider>
</template>
