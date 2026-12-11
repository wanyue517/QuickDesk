<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  FileText,
  ListTodo,
  Bell,
  Languages,
  Sparkles,
  X,
  Copy,
  Check,
  Loader2,
} from 'lucide-vue-next'
import { useDataStore, createDefaultSettings } from '@/stores/useDataStore'
import type { AppSettings } from '@/types/models'
import { computeReminderPreset, type ReminderPresetKey } from '@/utils/dateUtils'
import { translateText } from '@/services/translator'
import { isTauriRuntime, nativeBridge } from '@/services/bridge'

const dataStore = useDataStore()

const capturedText = ref('')
const panelMode = ref<'bar' | 'reminder' | 'translate'>('bar')
const captureId = ref<number | null>(null)
const toolbarAbove = ref(true)
const translating = ref(false)
const translatedText = ref('')
const translateMeta = ref('')
const translateError = ref<string | null>(null)
const copiedTranslation = ref(false)

let unlistenCapture: (() => void) | null = null
let unlistenDismiss: (() => void) | null = null
let unlistenSettings: (() => void) | null = null
let settingsRevision = 0
let translationRun = 0
let resizeScheduled = false
let resizeBusy = false
let resizeDirty = false
let lastSize = ''
// Shared with native BAR_WIDTH/BAR_HEIGHT. Mode changes only update the clipped region.
const TOOLBAR_WIDTH = 392
const PANEL_HEIGHT = { bar: 46, reminder: 83, translate: 236 } as const

const reminderPresets = computed(() => {
  const opts = {
    tonightTime: dataStore.settings.reminderTonightTime,
    tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
  }
  const keys: ReminderPresetKey[] = ['15m', '30m', '1h', 'tonight', 'tomorrow_morning']
  return keys.map((k) => computeReminderPreset(k, opts))
})

function queueWindowResize() {
  if (!isTauriRuntime()) return
  resizeDirty = true
  if (resizeBusy || resizeScheduled) return
  resizeScheduled = true
  // Hidden WebViews can suspend animation frames; nextTick still runs.
  void nextTick(() => {
    resizeScheduled = false
    void syncWindowToContent()
  })
}

async function syncWindowToContent() {
  if (resizeBusy) return
  resizeBusy = true
  resizeDirty = false
  try {
    await nextTick()
    const id = captureId.value
    if (id === null) return
    const width = TOOLBAR_WIDTH
    const height = PANEL_HEIGHT[panelMode.value]
    const key = `${id}:${width}:${height}`
    if (lastSize === key) return
    const { invoke } = await import('@tauri-apps/api/core')
    if (captureId.value !== id) return
    await invoke('resize_selection_toolbar', { width, height, captureId: id })
    lastSize = key
  } catch (error) {
    console.warn('QuickDesk toolbar resize failed', error)
  } finally {
    resizeBusy = false
    if (resizeDirty) queueWindowResize()
  }
}

watch([captureId, panelMode], queueWindowResize, { flush: 'post' })

async function hideSelf() {
  captureId.value = null
  if (!isTauriRuntime()) return
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('hide_selection_toolbar')
  } catch {
    // ignore
  }
}

async function dispatchAction(
  action: 'note' | 'todo' | 'reminder' | 'ai',
  text: string,
  options?: { fireAtUtc?: string; showMain?: boolean }
) {
  if (!text.trim()) return
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('dispatch_selection_action', {
      action,
      text,
      fireAtUtc: options?.fireAtUtc ?? null,
      showMain: options?.showMain ?? false,
    })
  }
  captureId.value = null
}

function openReminderPresets() {
  translationRun++
  translating.value = false
  panelMode.value = panelMode.value === 'reminder' ? 'bar' : 'reminder'
}

async function pickReminderPreset(fireAtUtc: string) {
  await dispatchAction('reminder', capturedText.value, { fireAtUtc, showMain: false })
}

async function runTranslate() {
  if (panelMode.value === 'translate') {
    translationRun++
    translating.value = false
    panelMode.value = 'bar'
    return
  }
  panelMode.value = 'translate'
  translating.value = true
  translatedText.value = ''
  translateError.value = null
  copiedTranslation.value = false

  const id = captureId.value
  const run = ++translationRun
  const res = await translateText(capturedText.value, {
    provider: dataStore.settings.translationProvider,
    targetLang: dataStore.settings.translationTargetLang,
    customUrl: dataStore.settings.customTranslationUrl,
    proxyUrl: dataStore.settings.translationProxyUrl,
    azureRegion: dataStore.settings.translationAzureRegion,
    aiConfig: {
      baseUrl: dataStore.settings.aiBaseUrl,
      model: dataStore.settings.aiModel,
      timeoutMs: dataStore.settings.aiTimeoutMs,
    },
  }).catch((err: unknown) => ({ ok: false, translatedText: '', providerLabel: '', detectedDirection: '', error: err instanceof Error ? err.message : String(err) }))

  if (captureId.value !== id || translationRun !== run) return
  translating.value = false
  if (res.ok) {
    translatedText.value = res.translatedText
    translateMeta.value = `${res.providerLabel} · ${res.detectedDirection}`
  } else {
    translateError.value = res.error || '翻译失败'
  }
}

async function copyTranslation() {
  if (!translatedText.value) return
  const id = captureId.value
  const copied = await nativeBridge.writeClipboardText(translatedText.value)
  if (!copied || captureId.value !== id) return
  copiedTranslation.value = true
  setTimeout(() => {
    if (captureId.value === id) copiedTranslation.value = false
  }, 1500)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    void hideSelf()
  }
}

onMounted(async () => {
  document.documentElement.style.background = 'transparent'
  document.body.style.background = 'transparent'
  window.addEventListener('keydown', onKeydown)

  if (isTauriRuntime()) {
    const { listen, emitTo } = await import('@tauri-apps/api/event')
    unlistenSettings = await listen<{ settings: AppSettings; revision: number }>('quickdesk://settings-changed', ({ payload }) => {
      if (payload.revision < settingsRevision) return
      settingsRevision = payload.revision
      dataStore.settings = { ...createDefaultSettings(), ...payload.settings }
      dataStore.applyThemeAndDensity()
    })
    unlistenDismiss = await listen<number>('quickdesk://selection-dismissed', ({ payload }) => {
      if (captureId.value !== payload) return
      translationRun++
      captureId.value = null
      panelMode.value = 'bar'
      translating.value = false
      copiedTranslation.value = false
    })
    unlistenCapture = await listen<{ text: string; above: boolean; captureId: number }>('quickdesk://selection-captured', (ev) => {
      translationRun++
      lastSize = ''
      capturedText.value = ev.payload.text
      toolbarAbove.value = ev.payload.above
      panelMode.value = 'bar'
      translatedText.value = ''
      translateError.value = null
      translating.value = false
      captureId.value = ev.payload.captureId
    })
    // Read configuration only; the main window is the sole business-state writer.
    const saved = await nativeBridge.loadStateBlob<{ settings?: Partial<AppSettings> }>('state_v1')
    const separate = await nativeBridge.loadStateBlob<Partial<AppSettings>>('settings_v1')
    if (settingsRevision === 0) {
      dataStore.settings = { ...createDefaultSettings(), ...saved?.settings, ...separate }
      dataStore.applyThemeAndDensity()
    }
    await emitTo('main', 'quickdesk://settings-request')
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  unlistenCapture?.()
  unlistenDismiss?.()
  unlistenSettings?.()

})
</script>

<template>
  <div class="relative w-full h-full bg-transparent select-none overflow-hidden">
    <div
      class="absolute left-[2px] right-[2px] flex rounded-[12px] bg-popover text-popover-foreground border border-border overflow-hidden"
      :class="toolbarAbove ? 'bottom-[2px] flex-col-reverse' : 'top-[2px] flex-col'"
      :style="{ height: `min(${PANEL_HEIGHT[panelMode] - 4}px, calc(100% - 4px))` }"
    >
      <!-- The action row stays attached to the selection-facing edge. -->
      <div class="h-[40px] shrink-0 px-[6px] py-[4px] flex items-center gap-[2px]" @mousedown.prevent>
        <button
          type="button"
          class="h-[32px] flex-1 min-w-0 px-[4px] rounded-[var(--radius)] inline-flex justify-center items-center gap-[6px] text-[13px] leading-[18px] font-medium text-foreground hover:bg-muted whitespace-nowrap cursor-pointer transition-colors"
          @click="dispatchAction('note', capturedText, { showMain: false })"
        >
          <FileText class="w-[16px] h-[16px] text-primary shrink-0" :stroke-width="1.75" />
          <span>笔记</span>
        </button>

        <button
          type="button"
          class="h-[32px] flex-1 min-w-0 px-[4px] rounded-[var(--radius)] inline-flex justify-center items-center gap-[6px] text-[13px] leading-[18px] font-medium text-foreground hover:bg-muted whitespace-nowrap cursor-pointer transition-colors"
          @click="dispatchAction('todo', capturedText, { showMain: false })"
        >
          <ListTodo class="w-[16px] h-[16px] text-primary shrink-0" :stroke-width="1.75" />
          <span>待办</span>
        </button>

        <button
          type="button"
          class="h-[32px] flex-1 min-w-0 px-[4px] rounded-[var(--radius)] inline-flex justify-center items-center gap-[6px] text-[13px] leading-[18px] font-medium whitespace-nowrap cursor-pointer transition-colors"
          :class="panelMode === 'reminder' ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-muted'"
          @click="openReminderPresets"
        >
          <Bell class="w-[16px] h-[16px] text-warning shrink-0" :stroke-width="1.75" />
          <span>提醒</span>
        </button>

        <button
          type="button"
          class="h-[32px] flex-1 min-w-0 px-[4px] rounded-[var(--radius)] inline-flex justify-center items-center gap-[6px] text-[13px] leading-[18px] font-medium whitespace-nowrap cursor-pointer transition-colors"
          :class="panelMode === 'translate' ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-muted'"
          @click="runTranslate"
        >
          <Languages class="w-[16px] h-[16px] text-info shrink-0" :stroke-width="1.75" />
          <span>翻译</span>
        </button>

        <button
          type="button"
          class="h-[32px] flex-1 min-w-0 px-[4px] rounded-[var(--radius)] inline-flex justify-center items-center gap-[6px] text-[13px] leading-[18px] font-medium text-primary hover:bg-accent whitespace-nowrap cursor-pointer transition-colors"
          @click="dispatchAction('ai', capturedText, { showMain: true })"
        >
          <Sparkles class="w-[16px] h-[16px] shrink-0" :stroke-width="1.75" />
          <span>AI</span>
        </button>

        <div class="w-px h-[16px] bg-border mx-[2px] shrink-0" />

        <button
          type="button"
          aria-label="关闭"
          class="w-[28px] h-[32px] rounded-[var(--radius)] flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer shrink-0 transition-colors"
          @click="hideSelf"
        >
          <X class="w-[16px] h-[16px]" :stroke-width="1.75" />
        </button>
      </div>

      <!-- Downward Expanding Quick Reminder Presets -->
      <div
        v-if="panelMode === 'reminder'"
        class="flex-1 min-h-0 overflow-hidden border-border bg-popover"
        :class="toolbarAbove ? 'border-b' : 'border-t'"
      >
        <div class="h-full min-h-0 px-[6px] py-[4px] grid grid-cols-5 gap-[4px] items-center overflow-y-auto">
        <button
          v-for="p in reminderPresets"
          :key="p.key"
          type="button"
          class="h-[28px] min-w-0 px-[4px] leading-[18px] rounded-[var(--radius)] bg-card border border-input hover:bg-accent hover:text-accent-foreground hover:border-primary/50 text-[12px] font-medium truncate cursor-pointer transition-colors"
          :title="p.label"
          @click="pickReminderPreset(p.fireAtUtc)"
        >
          {{ p.label }}
        </button>
        </div>
      </div>

      <!-- Downward Expanding Translation Panel (seamless popover background, auto-fit height) -->
      <div
        v-if="panelMode === 'translate'"
        class="flex-1 min-h-0 overflow-hidden border-border bg-popover"
        :class="toolbarAbove ? 'border-b' : 'border-t'"
      >
        <div class="h-full min-h-0 flex flex-col px-3 py-2.5 gap-2 overflow-hidden">
        <div v-if="translating" class="flex-1 flex items-center justify-center gap-2 text-[13px] text-muted-foreground">
          <Loader2 class="w-[16px] h-[16px] animate-spin text-primary shrink-0" />
          <span>翻译中…</span>
        </div>

        <div v-else-if="translateError" class="flex-1 min-h-0 overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-[20px] text-destructive select-text">
          {{ translateError }}
        </div>

        <template v-else>
          <div class="flex-1 min-h-0 overflow-y-auto text-[14px] leading-[21px] text-foreground select-text whitespace-pre-wrap break-words">
            {{ translatedText }}
          </div>
          <div class="shrink-0 pt-1.5 border-t border-border/60 flex items-center justify-between gap-2">
            <span class="min-w-0 text-[12px] text-muted-foreground truncate">{{ translateMeta }}</span>
            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                class="h-7 px-2.5 rounded-[var(--radius)] bg-secondary hover:bg-muted text-[12px] font-medium text-foreground inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                @click="copyTranslation"
              >
                <Check v-if="copiedTranslation" class="w-3.5 h-3.5 text-success" />
                <Copy v-else class="w-3.5 h-3.5" />
                <span>{{ copiedTranslation ? '已复制' : '复制' }}</span>
              </button>
              <button
                type="button"
                class="h-7 px-2.5 rounded-[var(--radius)] bg-primary text-primary-foreground text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors"
                @click="dispatchAction('note', `${capturedText}\n\n---\n${translatedText}`, { showMain: false })"
              >
                存为笔记
              </button>
            </div>
          </div>
        </template>
        </div>
      </div>
    </div>
  </div>
</template>
