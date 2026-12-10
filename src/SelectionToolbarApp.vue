<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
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
import { useDataStore } from '@/stores/useDataStore'
import { computeReminderPreset, type ReminderPresetKey } from '@/utils/dateUtils'
import { translateText } from '@/services/translator'
import { isTauriRuntime, nativeBridge } from '@/services/bridge'

const dataStore = useDataStore()

const capturedText = ref('')
const panelMode = ref<'bar' | 'reminder' | 'translate'>('bar')
const translating = ref(false)
const translatedText = ref('')
const translateMeta = ref('')
const translateError = ref<string | null>(null)
const copiedTranslation = ref(false)

let unlistenCapture: (() => void) | null = null

const reminderPresets = computed(() => {
  const opts = {
    tonightTime: dataStore.settings.reminderTonightTime,
    tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
  }
  const keys: ReminderPresetKey[] = ['15m', '30m', '1h', 'tonight', 'tomorrow_morning']
  return keys.map((k) => computeReminderPreset(k, opts))
})

async function resizeSelf(width: number, height: number) {
  if (!isTauriRuntime()) return
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('resize_selection_toolbar', { width, height })
  } catch {
    // ignore
  }
}

async function hideSelf() {
  panelMode.value = 'bar'
  translatedText.value = ''
  translateError.value = null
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
  panelMode.value = 'bar'
}

async function openReminderPresets() {
  if (panelMode.value === 'reminder') {
    panelMode.value = 'bar'
    await resizeSelf(392, 56)
    return
  }
  panelMode.value = 'reminder'
  await resizeSelf(412, 112)
}

async function pickReminderPreset(fireAtUtc: string) {
  await dispatchAction('reminder', capturedText.value, { fireAtUtc, showMain: false })
}

async function runTranslate() {
  if (panelMode.value === 'translate' && translatedText.value) {
    panelMode.value = 'bar'
    await resizeSelf(392, 56)
    return
  }
  panelMode.value = 'translate'
  translating.value = true
  translatedText.value = ''
  translateError.value = null
  copiedTranslation.value = false
  await resizeSelf(412, 224)

  // Reload latest settings in case user switched translation provider
  await dataStore.initialize()

  const res = await translateText(capturedText.value, {
    provider: dataStore.settings.translationProvider,
    targetLang: dataStore.settings.translationTargetLang,
    customUrl: dataStore.settings.customTranslationUrl,
    aiConfig: {
      baseUrl: dataStore.settings.aiBaseUrl,
      model: dataStore.settings.aiModel,
      timeoutMs: dataStore.settings.aiTimeoutMs,
    },
  })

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
  await nativeBridge.writeClipboardText(translatedText.value)
  copiedTranslation.value = true
  setTimeout(() => {
    copiedTranslation.value = false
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

  await dataStore.initialize()

  if (isTauriRuntime()) {
    const { listen } = await import('@tauri-apps/api/event')
    unlistenCapture = await listen<{ text: string }>('quickdesk://selection-captured', async (ev) => {
      capturedText.value = ev.payload.text
      panelMode.value = 'bar'
      translatedText.value = ''
      translateError.value = null
      await dataStore.initialize()
    })
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  unlistenCapture?.()
})
</script>

<template>
  <div class="w-full h-full p-1 flex flex-col bg-transparent select-none">
    <div class="w-full rounded-[12px] bg-popover text-popover-foreground border border-border shadow-lg overflow-hidden">
      <!-- Primary Action Pill Bar -->
      <div class="h-11 px-2 flex items-center justify-between gap-1">
        <div class="flex items-center gap-0.5">
          <button
            type="button"
            class="h-8 px-2.5 rounded-[var(--radius)] inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground hover:bg-muted whitespace-nowrap cursor-pointer transition-colors"
            @click="dispatchAction('note', capturedText, { showMain: false })"
          >
            <FileText class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
            <span>笔记</span>
          </button>

          <button
            type="button"
            class="h-8 px-2.5 rounded-[var(--radius)] inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground hover:bg-muted whitespace-nowrap cursor-pointer transition-colors"
            @click="dispatchAction('todo', capturedText, { showMain: false })"
          >
            <ListTodo class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
            <span>待办</span>
          </button>

          <button
            type="button"
            class="h-8 px-2.5 rounded-[var(--radius)] inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap cursor-pointer transition-colors"
            :class="panelMode === 'reminder' ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-muted'"
            @click="openReminderPresets"
          >
            <Bell class="w-4 h-4 text-warning shrink-0" :stroke-width="1.75" />
            <span>提醒</span>
          </button>

          <button
            type="button"
            class="h-8 px-2.5 rounded-[var(--radius)] inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap cursor-pointer transition-colors"
            :class="panelMode === 'translate' ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-muted'"
            @click="runTranslate"
          >
            <Languages class="w-4 h-4 text-info shrink-0" :stroke-width="1.75" />
            <span>翻译</span>
          </button>

          <button
            type="button"
            class="h-8 px-2.5 rounded-[var(--radius)] inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:bg-accent whitespace-nowrap cursor-pointer transition-colors"
            @click="dispatchAction('ai', capturedText, { showMain: true })"
          >
            <Sparkles class="w-4 h-4 shrink-0" :stroke-width="1.75" />
            <span>AI</span>
          </button>
        </div>

        <button
          type="button"
          aria-label="关闭"
          class="w-7 h-7 rounded-[var(--radius)] flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer shrink-0"
          @click="hideSelf"
        >
          <X class="w-4 h-4" :stroke-width="1.75" />
        </button>
      </div>

      <!-- Step 2: Quick Reminder Time Presets ONLY -->
      <div
        v-if="panelMode === 'reminder'"
        class="px-2.5 py-2 border-t border-border bg-card/60 flex items-center gap-1.5 flex-wrap"
      >
        <button
          v-for="p in reminderPresets"
          :key="p.key"
          type="button"
          class="h-7 px-2.5 rounded-[var(--radius)] bg-card border border-input hover:bg-accent hover:text-accent-foreground hover:border-primary/50 text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors"
          @click="pickReminderPreset(p.fireAtUtc)"
        >
          {{ p.label }}
        </button>
      </div>

      <!-- Step 2: Inline Translation Result Panel -->
      <div
        v-if="panelMode === 'translate'"
        class="p-3 border-t border-border bg-card/80 space-y-2"
      >
        <div v-if="translating" class="py-4 flex items-center justify-center gap-2 text-[13px] text-muted-foreground">
          <Loader2 class="w-4 h-4 animate-spin text-primary" />
          <span>翻译中…</span>
        </div>

        <div v-else-if="translateError" class="text-[13px] text-destructive py-2">
          {{ translateError }}
        </div>

        <template v-else>
          <div class="max-h-24 overflow-y-auto text-[14px] leading-[21px] text-foreground select-text whitespace-pre-wrap break-words">
            {{ translatedText }}
          </div>
          <div class="pt-1.5 border-t border-border/60 flex items-center justify-between gap-2">
            <span class="text-[12px] text-muted-foreground truncate">{{ translateMeta }}</span>
            <div class="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                class="h-7 px-2.5 rounded-[var(--radius)] bg-secondary hover:bg-muted text-[12px] font-medium text-foreground inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                @click="copyTranslation"
              >
                <Check v-if="copiedTranslation" class="w-3.5 h-3.5 text-success" />
                <Copy v-else class="w-3.5 h-3.5" />
                <span>{{ copiedTranslation ? '已复制' : '复制' }}</span>
              </button>
              <button
                type="button"
                class="h-7 px-2.5 rounded-[var(--radius)] bg-primary text-primary-foreground text-[12px] font-medium whitespace-nowrap cursor-pointer"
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
</template>
