<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { TooltipProvider } from 'reka-ui'
import { Loader2 } from 'lucide-vue-next'

import AppTitleBar from '@/components/common/AppTitleBar.vue'
import NavRail from '@/components/common/NavRail.vue'
import ToastHost from '@/components/common/ToastHost.vue'
import DropOverlay from '@/components/common/DropOverlay.vue'
import GlobalSearchOverlay from '@/components/common/GlobalSearchOverlay.vue'
import AiPanel from '@/components/common/AiPanel.vue'
import FirstRunOverlay from '@/components/common/FirstRunOverlay.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'

import HomeView from '@/views/HomeView.vue'
import NotesListView from '@/views/NotesListView.vue'
import TodoListView from '@/views/TodoListView.vue'
import BatchTodoPreview from '@/views/BatchTodoPreview.vue'
import RemindersListView from '@/views/RemindersListView.vue'
import CalendarView from '@/views/CalendarView.vue'
import CalendarBatchView from '@/views/CalendarBatchView.vue'
import ClipboardView from '@/views/ClipboardView.vue'
import SettingsView from '@/views/SettingsView.vue'
import ArchiveTrashView from '@/views/ArchiveTrashView.vue'

import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { isImeComposing } from '@/utils/ime'
import { isTauriRuntime, nativeBridge } from '@/services/bridge'
import { checkForAppUpdate } from '@/services/updater'
import type { AppSettings } from '@/types/models'
import { splitTextToTodos } from '@/utils/taskSplitter'
import { formatReminderDisplay } from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()

const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 800)
let dragLeaveTimer: ReturnType<typeof setTimeout> | null = null
let reminderInterval: ReturnType<typeof setInterval> | null = null
const unlistenFns: Array<() => void> = []
let updateInterval: ReturnType<typeof setInterval> | null = null
let lastUpdateCheck = 0
let notifiedVersion = ''
let settingsQueue: Promise<void> = Promise.resolve()
let settingsRevision = 0

function publishSettings() {
  if (!dataStore.initialized) return
  const settings = JSON.parse(JSON.stringify(dataStore.settings)) as AppSettings
  const revision = ++settingsRevision
  settingsQueue = settingsQueue.catch(() => {}).then(async () => {
    await nativeBridge.saveStateBlob('settings_v1', settings)
    if (isTauriRuntime()) {
      const { emitTo } = await import('@tauri-apps/api/event')
      const { invoke } = await import('@tauri-apps/api/core')
      await Promise.all([
        emitTo('selection-toolbar', 'quickdesk://settings-changed', { settings, revision }),
        invoke('apply_live_window_settings', { autoHide: settings.autoHideOnBlur, centerOnShow: settings.windowPosition === 'center', selectionEnabled: settings.globalSelectionEnabled }),
      ])
    }
  }).catch((err) => { console.error('QuickDesk settings sync failed', err); appStore.showToast('设置同步失败，请重试', { variant: 'destructive' }) })
}

watch(() => dataStore.settings, publishSettings, { deep: true, flush: 'sync' })

async function autoCheckUpdate() {
  if (!isTauriRuntime() || Date.now() - lastUpdateCheck < 60_000) return
  lastUpdateCheck = Date.now()
  const update = await checkForAppUpdate(true)
  if (update && notifiedVersion !== update.version) {
    notifiedVersion = update.version
    appStore.showToast(`发现新版本 v${update.version}`, {
      variant: 'info', duration: 8000,
      action: { label: '立即更新', onClick: () => appStore.openSettings('about') },
    })
  }
}
function onOnline() { lastUpdateCheck = 0; void autoCheckUpdate() }

function onResize() {
  viewportWidth.value = window.innerWidth
}

function onGlobalKeydown(e: KeyboardEvent) {
  if (!dataStore.initialized || isImeComposing(e)) return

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
        appStore.openCalendarJournalForm()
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
    if (!document.querySelector('[role="dialog"]')) {
      void nativeBridge.hideWindow()
    }
  }
}

function hasTextDragPayload(e: DragEvent): boolean {
  if (!dataStore.initialized) return false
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

function onGlobalContextMenu(e: MouseEvent) {
  const target = e.target as HTMLElement | null
  if (!target) return
  if (target.closest('input, textarea, [contenteditable="true"]')) return
  // Suppress raw browser context menu; module rows provide dedicated QdContextMenu
  e.preventDefault()
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    dataStore.checkOverdueReminders()
    void autoCheckUpdate()
  }
}

async function setupTauriListeners() {
  if (!isTauriRuntime()) return
  try {
    const { listen } = await import('@tauri-apps/api/event')
    unlistenFns.push(await listen('quickdesk://settings-request', publishSettings))
    unlistenFns.push(
      await listen<string>('quickdesk://navigate', (event) => {
        if (!dataStore.initialized) return
        const dest = event.payload
        if (dest === 'new_note') {
          const n = dataStore.createNote('')
          appStore.openNoteEditor(n.id)
        } else if (dest === 'new_reminder') {
          appStore.openReminderForm()
        } else if (dest === 'ai') {
          appStore.openAiPanel({ mode: 'global', label: '', text: '' })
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
        if (!dataStore.initialized) return
        const res = dataStore.captureClipboardText(event.payload.text, event.payload.sourceHint ?? null)
        if (res.status === 'skipped_oversize') {
          appStore.showToast('内容过大，未记录', { variant: 'info', duration: 2000 })
        }
      })
    )

    unlistenFns.push(
      await listen<boolean>('quickdesk://toggle-clipboard', () => {
        if (!dataStore.initialized) return
        dataStore.updateSettings({ clipboardEnabled: !dataStore.settings.clipboardEnabled })
      })
    )

    unlistenFns.push(
      await listen<{ action: string; text: string; fireAtUtc?: string }>(
        'quickdesk://selection-action',
        (event) => {
          if (!dataStore.initialized) return
          const { action, text, fireAtUtc } = event.payload
          if (!text?.trim()) return
          if (action === 'note') {
            const created = dataStore.createNote(text)
            appStore.registerUndo('已创建笔记', () => dataStore.permanentlyDeleteNote(created.id), '已保存至笔记')
            void nativeBridge.sendSystemNotification('QuickDesk', '已保存至笔记')
          } else if (action === 'todo') {
            const split = splitTextToTodos(text)
            if (split.candidates.length > 1 && split.confidence === 'high') {
              const batch = dataStore.createTasksBatch({ candidates: split.candidates, createAsGroup: true })
              appStore.registerUndo(
                `创建 ${batch.createdTasks.length} 条待办`,
                () => dataStore.undoTaskBatch(batch.batchId, batch.group?.id ?? null),
                `已创建 ${batch.createdTasks.length} 条待办`
              )
            } else {
              const created = dataStore.createTask({ title: text.slice(0, 200) })
              appStore.registerUndo('已创建待办', () => dataStore.permanentlyDeleteTask(created.id), '已添加至待办')
            }
            void nativeBridge.sendSystemNotification('QuickDesk', '已添加至待办')
          } else if (action === 'reminder' && fireAtUtc) {
            const created = dataStore.createReminder({ content: text.slice(0, 200), fireAtUtc })
            const label = formatReminderDisplay(created.fireAtUtc)
            appStore.registerUndo('已创建提醒', () => dataStore.softDeleteReminder(created.id), `已设置 ${label} 提醒`)
            void nativeBridge.sendSystemNotification('QuickDesk', `已设置 ${label} 提醒`)
          } else if (action === 'ai') {
            appStore.openAiPanel({
              mode: 'context',
              sourceType: 'selection',
              label: `已选 ${text.length} 字`,
              text,
            })
          }
        }
      )
    )
  } catch {
    // ignore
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

  await setupTauriListeners()
  await initializeAndApplySettings()
  void autoCheckUpdate()
  updateInterval = setInterval(() => { void autoCheckUpdate() }, 15 * 60_000)
  window.addEventListener('online', onOnline)
  window.addEventListener('focus', autoCheckUpdate)
  reminderInterval = setInterval(() => { dataStore.checkOverdueReminders() }, 15_000)
})

async function initializeAndApplySettings() {
  await dataStore.initialize()
  if (!dataStore.initialized) return
  publishSettings()
  if (isTauriRuntime()) {
    await nativeBridge.setAlwaysOnTop(dataStore.settings.alwaysOnTop)
    for (const shortcut of dataStore.settings.shortcuts) {
      const result = await nativeBridge.registerShortcut(shortcut.id, shortcut.accelerator)
      shortcut.status = result.ok ? 'ok' : 'conflict'
      shortcut.conflictMessage = result.ok ? undefined : result.error
    }
  }
}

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
  if (updateInterval) clearInterval(updateInterval)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('focus', autoCheckUpdate)
  unlistenFns.forEach((fn) => fn())
})
</script>

<template>
  <TooltipProvider :delay-duration="300">
    <div
      class="w-full h-full flex flex-col bg-background text-foreground overflow-hidden rounded-[var(--app-window-radius)] border border-border"
      @contextmenu="onGlobalContextMenu"
    >
      <AppTitleBar v-if="dataStore.initialized" />
      <div v-else data-tauri-drag-region class="h-[var(--app-titlebar-height)] shrink-0 px-3 flex items-center border-b border-border text-[12px]">QuickDesk</div>

      <div class="flex-1 min-h-0 flex relative overflow-hidden">
        <NavRail v-if="dataStore.initialized" />

        <main class="flex-1 min-w-0 min-h-0 flex flex-col relative p-[var(--app-content-padding)] overflow-hidden">
          <div v-if="!dataStore.initialized && !dataStore.initError" class="flex-1 flex items-center justify-center gap-2 text-[12px] text-muted-foreground">
            <Loader2 class="w-4 h-4 animate-spin text-primary" />
            <span>加载中…</span>
          </div>

          <EmptyErrorState
            v-else-if="dataStore.initError"
            variant="error"
            message="本地数据加载失败，已停止写入以保护历史记录。"
            action-label="重试"
            @action="initializeAndApplySettings()"
          />

          <template v-else>
            <HomeView v-if="appStore.currentPage === 'U01'" />
            <NotesListView v-else-if="appStore.currentPage === 'U02' || appStore.currentPage === 'U03'" />
            <TodoListView v-else-if="appStore.currentPage === 'U04' || appStore.currentPage === 'U05'" />
            <BatchTodoPreview v-else-if="appStore.currentPage === 'U06'" />
            <RemindersListView v-else-if="appStore.currentPage === 'U07' || appStore.currentPage === 'U08'" />
            <CalendarView v-else-if="appStore.currentPage === 'U10' || appStore.currentPage === 'U11'" />
            <CalendarBatchView v-else-if="appStore.currentPage === 'U12'" />
            <ClipboardView v-else-if="appStore.currentPage === 'U13' || appStore.currentPage === 'U14'" />
            <SettingsView v-else-if="appStore.currentPage === 'U19'" />
            <ArchiveTrashView v-else-if="appStore.currentPage === 'U21'" />
          </template>

          <DropOverlay v-if="appStore.dropOverlayOpen" />
        </main>

        <!-- Smoothly animated AI Sidebar (never force-resizes window) -->
        <div
          v-if="dataStore.initialized && viewportWidth >= 960"
          class="shrink-0 h-full overflow-hidden transition-[width,opacity] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]"
          :class="appStore.aiPanelOpen ? 'w-[var(--app-ai-width)] opacity-100' : 'w-0 opacity-0 pointer-events-none'"
        >
          <AiPanel />
        </div>
        <div
          v-else-if="dataStore.initialized"
          class="absolute inset-y-0 right-0 z-30 shadow-xl flex transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]"
          :class="appStore.aiPanelOpen ? 'translate-x-0' : 'translate-x-full pointer-events-none'"
        >
          <AiPanel />
        </div>
      </div>

      <GlobalSearchOverlay v-if="dataStore.initialized" />
      <FirstRunOverlay />
      <ToastHost />
    </div>
  </TooltipProvider>
</template>
