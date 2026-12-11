<script setup lang="ts">
import { ref, watch } from 'vue'
import { Download, Upload, Trash2, Archive, Bell, RotateCcw, RefreshCw, Check } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdSwitch from '@/components/ui/QdSwitch.vue'
import QdSelect from '@/components/ui/QdSelect.vue'
import QdTimePicker from '@/components/ui/QdTimePicker.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore, createDefaultSettings } from '@/stores/useDataStore'
import { isTauriRuntime, nativeBridge } from '@/services/bridge'
import { testAiConnection, type AiTestResult } from '@/services/aiClient'
import { translateText } from '@/services/translator'
import {
  availableUpdate,
  checkForAppUpdate,
  downloadAndInstallUpdate,
  downloadProgress,
  updaterError,
  updaterStatus,
} from '@/services/updater'
import type { AppSettings, BackupPayload } from '@/types/models'

const appStore = useAppStore()
const dataStore = useDataStore()

const sections = [
  { id: 'general', label: '通用' },
  { id: 'shortcuts', label: '快捷键' },
  { id: 'appearance', label: '外观主题' },
  { id: 'reminders', label: '提醒' },
  { id: 'clipboard', label: '剪贴板' },
  { id: 'selection', label: '划词与翻译' },
  { id: 'ai', label: 'AI 助手' },
  { id: 'data', label: '数据管理' },
  { id: 'about', label: '关于' },
] as const

const translationProviderOptions = [
  { value: 'builtin', label: '自动选择（免费）' },
  { value: 'azure', label: 'Azure Translator（API）' },
  { value: 'deepl', label: 'DeepL（API）' },
  { value: 'edge', label: 'Edge（旧版网页接口）' },
  { value: 'youdao', label: '有道（旧版网页接口）' },
  { value: 'mymemory', label: 'MyMemory 翻译' },
  { value: 'google', label: 'Google 翻译' },
  { value: 'ai', label: 'AI 翻译' },
  { value: 'custom', label: '自定义接口' },
]

const translationTargetOptions = [
  { value: 'auto', label: '自动中英互译' },
  { value: 'zh', label: '始终译为中文' },
  { value: 'en', label: '始终译为英文' },
]

const translationKeyInput = ref('')
const translationKeySaved = ref(false)
const translationKeyBusy = ref(false)
watch(() => dataStore.settings.translationProvider, async (provider) => {
  translationKeyInput.value = ''
  translationKeySaved.value = false
  if (!isTauriRuntime() || (provider !== 'azure' && provider !== 'deepl')) return
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const saved = await invoke<boolean>('has_translation_api_key', { provider })
    if (dataStore.settings.translationProvider === provider) translationKeySaved.value = saved
  } catch { /* credential status is optional */ }
}, { immediate: true })

async function saveTranslationKey(clear = false) {
  const provider = dataStore.settings.translationProvider
  if (translationKeyBusy.value || (provider !== 'azure' && provider !== 'deepl')) return
  if (!clear && !translationKeyInput.value.trim()) return
  translationKeyBusy.value = true
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('save_translation_api_key', { provider, apiKey: clear ? '' : translationKeyInput.value })
    if (dataStore.settings.translationProvider === provider) {
      translationKeySaved.value = !clear
      translationKeyInput.value = ''
    }
    appStore.showToast(clear ? '已清除翻译密钥' : '已保存翻译密钥', { variant: 'success' })
  } catch (error) {
    appStore.showToast(error instanceof Error ? error.message : String(error), { variant: 'destructive' })
  } finally { translationKeyBusy.value = false }
}

const translationTesting = ref(false)
const translationTestResult = ref<{ ok: boolean; message: string } | null>(null)
async function testTranslation() {
  if (translationTesting.value) return
  translationTesting.value = true
  translationTestResult.value = null
  const settings = { ...dataStore.settings }
  try {
    const target = settings.translationTargetLang === 'en' ? 'en' : 'zh'
    const result = await translateText(target === 'en' ? '早上好，今天过得怎么样？' : 'Good morning, how are you today?', {
      provider: settings.translationProvider, targetLang: target,
      customUrl: settings.customTranslationUrl, proxyUrl: settings.translationProxyUrl, azureRegion: settings.translationAzureRegion,
      aiConfig: { baseUrl: settings.aiBaseUrl, model: settings.aiModel, timeoutMs: settings.aiTimeoutMs },
    })
    translationTestResult.value = { ok: result.ok, message: result.ok ? result.translatedText : result.error || '翻译失败' }
  } catch (error) {
    translationTestResult.value = { ok: false, message: error instanceof Error ? error.message : String(error) }
  } finally { translationTesting.value = false }
}

async function toggleGlobalSelection(val: boolean) {
  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('set_global_selection_enabled', { enabled: val })
    } catch {
      appStore.showToast('划词设置失败，请重试', { variant: 'destructive' })
      return
    }
  }
  dataStore.updateSettings({ globalSelectionEnabled: val })
  appStore.showToast(val ? '已开启全局划词工具栏' : '已关闭全局划词工具栏', { duration: 1600 })
}

const themePresets: Array<{
  id: AppSettings['theme']
  label: string
  bg: string
  accent: string
}> = [
  { id: 'light', label: '纸墨浅色', bg: '#F3F0E7', accent: '#416B58' },
  { id: 'dark', label: '森林深色', bg: '#222620', accent: '#A1C5AE' },
  { id: 'snow', label: '极简素白', bg: '#F6F7F9', accent: '#2563EB' },
  { id: 'warm', label: '暖阳米杏', bg: '#F9F3E8', accent: '#B45309' },
  { id: 'midnight', label: '静谧夜蓝', bg: '#171A21', accent: '#7AA2F7' },
  { id: 'system', label: '跟随系统', bg: '#EAE6DB', accent: '#416B58' },
]

const afterSaveOptions = [
  { value: 'stay', label: '停留在当前页面' },
  { value: 'hide', label: '隐藏窗口' },
]

const windowPositionOptions = [
  { value: 'center', label: '屏幕居中' },
  { value: 'last', label: '上次位置' },
]

const clipboardLimitOptions = [
  { value: '100', label: '100 条' },
  { value: '200', label: '200 条' },
  { value: '500', label: '500 条' },
]

const apiKeyInput = ref('')
const testingAi = ref(false)
const aiTestResult = ref<AiTestResult | null>(null)

const includeClipboardInBackup = ref(false)
const restoreConfirmOpen = ref(false)
const pendingRestorePayload = ref<BackupPayload | null>(null)
const pendingRestoreSummary = ref('')
const fileInputRef = ref<HTMLInputElement | null>(null)

const excludedAppInput = ref('')

async function toggleStartup(val: boolean) {
  const res = await nativeBridge.setAutostart(val)
  if (!res.ok) {
    appStore.showToast(res.error || '设置失败', { variant: 'destructive' })
    return
  }
  dataStore.updateSettings({ launchAtStartup: val })
  appStore.showToast('已保存', { duration: 1500 })
}

async function updateShortcut(id: 'toggle_window' | 'open_clipboard' | 'open_ai', accelerator: string) {
  const res = await nativeBridge.registerShortcut(id, accelerator)
  const next = dataStore.settings.shortcuts.map((s) =>
    s.id === id
      ? {
          ...s,
          accelerator: res.ok ? accelerator : s.accelerator,
          status: res.ok ? ('ok' as const) : ('conflict' as const),
          conflictMessage: res.ok ? undefined : '快捷键已被占用',
        }
      : s
  )
  dataStore.updateSettings({ shortcuts: next })
  appStore.showToast(res.ok ? '已保存' : '快捷键冲突，请更换组合', {
    variant: res.ok ? 'success' : 'warning',
  })
}

async function resetShortcuts() {
  for (const shortcut of createDefaultSettings().shortcuts) {
    await updateShortcut(shortcut.id, shortcut.accelerator)
  }
}

async function testNotification() {
  const res = await nativeBridge.sendSystemNotification(
    'QuickDesk 提醒',
    dataStore.settings.reminderNotificationPreview
      ? '这是一条测试通知'
      : '您有一条新的提醒'
  )
  dataStore.updateSettings({
    notificationPermission: res.ok ? 'granted' : 'denied',
  })
  appStore.showToast(res.ok ? '已发送测试通知' : '系统通知未开启', {
    variant: res.ok ? 'success' : 'warning',
  })
}

function addExcludedApp() {
  const name = excludedAppInput.value.trim()
  if (!name) return
  if (!dataStore.settings.clipboardExcludedApps.includes(name)) {
    dataStore.updateSettings({
      clipboardExcludedApps: [...dataStore.settings.clipboardExcludedApps, name],
    })
  }
  excludedAppInput.value = ''
}

function removeExcludedApp(name: string) {
  dataStore.updateSettings({
    clipboardExcludedApps: dataStore.settings.clipboardExcludedApps.filter((a) => a !== name),
  })
}

async function saveAiConfig() {
  try {
    if (apiKeyInput.value.trim()) {
      await dataStore.saveAiKey(apiKeyInput.value.trim())
      apiKeyInput.value = ''
    }
    appStore.showToast(dataStore.hasAiKey ? '已保存' : '请填写 API Key', {
      variant: dataStore.hasAiKey ? 'success' : 'info',
    })
  } catch {
    appStore.showToast('保存失败，请重试', { variant: 'destructive' })
  }
}

async function clearAiKey() {
  await dataStore.saveAiKey('')
  apiKeyInput.value = ''
  aiTestResult.value = null
  appStore.showToast('已清除')
}

async function handleTestAi() {
  testingAi.value = true
  aiTestResult.value = null
  try {
    aiTestResult.value = await testAiConnection(
      {
        baseUrl: dataStore.settings.aiBaseUrl,
        model: dataStore.settings.aiModel,
        timeoutMs: dataStore.settings.aiTimeoutMs,
      },
      apiKeyInput.value.trim() || undefined
    )
  } finally {
    testingAi.value = false
  }
}

function exportAllMarkdown() {
  const chunks = dataStore.activeNotes.map((n) => `# ${n.title}\n\n${n.markdown}\n\n---\n`)
  const blob = new Blob([chunks.join('\n') || '# QuickDesk 笔记\n'], {
    type: 'text/markdown;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `quickdesk-notes-${new Date().toISOString().slice(0, 10)}.md`
  a.click()
  URL.revokeObjectURL(url)
  appStore.showToast('导出成功')
}

function exportFullBackup() {
  const payload = dataStore.buildBackupPayload(includeClipboardInBackup.value)
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `quickdesk-backup-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)
  appStore.showToast('备份已导出', { variant: 'success' })
}

function onRestoreFileChange(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result)) as BackupPayload
      if (!Array.isArray(parsed.notes)) throw new Error('无效文件')
      pendingRestorePayload.value = parsed
      pendingRestoreSummary.value = `将从「${file.name}」恢复 ${parsed.notes.length} 篇笔记、${parsed.tasks?.length || 0} 条待办与 ${parsed.reminders?.length || 0} 条提醒，当前数据将被覆盖。`
      restoreConfirmOpen.value = true
    } catch {
      appStore.showToast('备份文件无效', { variant: 'destructive' })
    } finally {
      if (fileInputRef.value) fileInputRef.value.value = ''
    }
  }
  reader.readAsText(file)
}

function confirmRestore() {
  if (!pendingRestorePayload.value) return
  try {
    dataStore.restoreFromBackup(pendingRestorePayload.value)
    pendingRestorePayload.value = null
    appStore.showToast('恢复成功', { variant: 'success' })
  } catch {
    appStore.showToast('恢复失败', { variant: 'destructive' })
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      title="设置"
      show-back
      back-label="返回"
      @back="appStore.closeSettings()"
    />

    <div class="flex-1 min-h-0 flex gap-4 overflow-hidden">
      <!-- Left Category Sidebar -->
      <aside class="w-[136px] shrink-0 overflow-y-auto border-r border-border pr-3 space-y-1">
        <button
          v-for="s in sections"
          :key="s.id"
          type="button"
          class="w-full h-9 px-3 rounded-[var(--radius)] text-left text-[14px] transition-colors cursor-pointer"
          :class="
            appStore.activeSettingsSection === s.id
              ? 'bg-accent text-accent-foreground font-medium'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
          "
          @click="appStore.activeSettingsSection = s.id"
        >
          {{ s.label }}
        </button>
      </aside>

      <!-- Right Scrollable Form -->
      <div class="flex-1 min-w-0 overflow-y-auto pr-1 space-y-4 text-[14px]">
        <!-- General -->
        <template v-if="appStore.activeSettingsSection === 'general'">
          <div class="flex items-center justify-between gap-2 py-1">
            <div>
              <div class="font-medium text-foreground">开机启动</div>
              <div class="text-[11px] text-muted-foreground">登录后自动运行并最小化至托盘</div>
            </div>
            <QdSwitch :model-value="dataStore.settings.launchAtStartup" aria-label="开机启动" @update:model-value="toggleStartup" />
          </div>

          <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
            <div>
              <div class="font-medium text-foreground">失去焦点时自动隐藏</div>
              <div class="text-[11px] text-muted-foreground">点击窗口外部后自动收起</div>
            </div>
            <QdSwitch
              :model-value="dataStore.settings.autoHideOnBlur"
              aria-label="失去焦点时自动隐藏"
              @update:model-value="dataStore.updateSettings({ autoHideOnBlur: $event })"
            />
          </div>

          <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
            <span class="font-medium text-foreground">快速记录保存后</span>
            <QdSelect
              :model-value="dataStore.settings.afterSaveBehavior"
              :options="afterSaveOptions"
              class="w-40"
              @update:model-value="dataStore.updateSettings({ afterSaveBehavior: $event as 'stay' | 'hide' })"
            />
          </div>

          <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
            <span class="font-medium text-foreground">窗口呼出位置</span>
            <QdSelect
              :model-value="dataStore.settings.windowPosition"
              :options="windowPositionOptions"
              class="w-40"
              @update:model-value="dataStore.updateSettings({ windowPosition: $event as 'center' | 'last' })"
            />
          </div>
        </template>

        <!-- Shortcuts -->
        <template v-else-if="appStore.activeSettingsSection === 'shortcuts'">
          <div class="space-y-2">
            <div
              v-for="sc in dataStore.settings.shortcuts"
              :key="sc.id"
              class="p-2.5 bg-card border border-border rounded-[var(--radius)] space-y-1"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-medium text-foreground">{{ sc.label }}</span>
                <input
                  :value="sc.accelerator"
                  type="text"
                  class="w-36 h-7 px-2 text-right font-mono text-[11px] bg-background border border-input rounded-[var(--radius)]"
                  @change="updateShortcut(sc.id, ($event.target as HTMLInputElement).value.trim())"
                />
              </div>
              <div v-if="sc.status === 'conflict'" class="text-[11px] text-destructive">
                {{ sc.conflictMessage }}
              </div>
            </div>
            <QdButton variant="secondary" size="sm" @click="resetShortcuts">
              <RotateCcw class="w-3.5 h-3.5" />
              <span>恢复默认</span>
            </QdButton>
          </div>
        </template>

        <!-- Appearance & Preset Themes -->
        <template v-else-if="appStore.activeSettingsSection === 'appearance'">
          <div class="space-y-3.5">
            <div>
              <div class="font-medium text-foreground mb-2">预设主题</div>
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <button
                  v-for="preset in themePresets"
                  :key="preset.id"
                  type="button"
                  class="p-2.5 rounded-[var(--radius)] border text-left transition-all cursor-pointer flex items-center justify-between gap-2 whitespace-nowrap"
                  :class="
                    dataStore.settings.theme === preset.id
                      ? 'border-primary bg-accent/50 shadow-2xs'
                      : 'border-border bg-card hover:bg-muted/60'
                  "
                  @click="dataStore.updateSettings({ theme: preset.id })"
                >
                  <div class="flex items-center gap-2 min-w-0">
                    <span
                      class="w-5 h-5 rounded-full border border-border/80 shrink-0 flex items-center justify-center"
                      :style="{ backgroundColor: preset.bg }"
                    >
                      <span class="w-2.5 h-2.5 rounded-full" :style="{ backgroundColor: preset.accent }" />
                    </span>
                    <span class="text-[12px] font-medium truncate">{{ preset.label }}</span>
                  </div>
                  <Check v-if="dataStore.settings.theme === preset.id" class="w-3.5 h-3.5 text-primary shrink-0" />
                </button>
              </div>
            </div>

            <div class="pt-2.5 border-t border-border/60">
              <div class="font-medium text-foreground mb-2">列表侧边栏</div>
              <div class="grid grid-cols-3 gap-2 max-w-[380px]">
                <QdButton
                  :variant="(dataStore.settings.sidebarMode ?? 'default') === 'default' ? 'primary' : 'secondary'"
                  size="sm"
                  @click="dataStore.updateSettings({ sidebarMode: 'default' })"
                >
                  默认（可折叠）
                </QdButton>
                <QdButton
                  :variant="dataStore.settings.sidebarMode === 'pinned' ? 'primary' : 'secondary'"
                  size="sm"
                  @click="dataStore.updateSettings({ sidebarMode: 'pinned' })"
                >
                  固定侧边栏
                </QdButton>
                <QdButton
                  :variant="dataStore.settings.sidebarMode === 'none' ? 'primary' : 'secondary'"
                  size="sm"
                  @click="dataStore.updateSettings({ sidebarMode: 'none' })"
                >
                  无侧边栏
                </QdButton>
              </div>
            </div>

            <div class="pt-2.5 border-t border-border/60">
              <div class="font-medium text-foreground mb-2">列表密度</div>
              <div class="grid grid-cols-2 gap-2 max-w-[260px]">
                <QdButton
                  :variant="dataStore.settings.density === 'standard' ? 'primary' : 'secondary'"
                  size="sm"
                  @click="dataStore.updateSettings({ density: 'standard' })"
                >
                  标准
                </QdButton>
                <QdButton
                  :variant="dataStore.settings.density === 'compact' ? 'primary' : 'secondary'"
                  size="sm"
                  @click="dataStore.updateSettings({ density: 'compact' })"
                >
                  紧凑
                </QdButton>
              </div>
            </div>
          </div>
        </template>

        <!-- Reminders -->
        <template v-else-if="appStore.activeSettingsSection === 'reminders'">
          <div class="space-y-3">
            <div class="grid grid-cols-2 gap-3 max-w-[320px]">
              <div>
                <label class="block text-[11px] text-muted-foreground mb-1">「今晚」提醒时间</label>
                <QdTimePicker
                  :model-value="dataStore.settings.reminderTonightTime"
                  class="w-full"
                  @update:model-value="dataStore.updateSettings({ reminderTonightTime: $event })"
                />
              </div>
              <div>
                <label class="block text-[11px] text-muted-foreground mb-1">「明早」提醒时间</label>
                <QdTimePicker
                  :model-value="dataStore.settings.reminderTomorrowMorningTime"
                  class="w-full"
                  @update:model-value="dataStore.updateSettings({ reminderTomorrowMorningTime: $event })"
                />
              </div>
            </div>

            <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
              <div>
                <div class="font-medium text-foreground">通知显示内容详情</div>
                <div class="text-[11px] text-muted-foreground">关闭后弹窗仅显示新提醒提示</div>
              </div>
              <QdSwitch
                :model-value="dataStore.settings.reminderNotificationPreview"
                aria-label="通知显示内容详情"
                @update:model-value="dataStore.updateSettings({ reminderNotificationPreview: $event })"
              />
            </div>

            <div class="pt-1 border-t border-border/60 flex items-center justify-between">
              <span class="text-muted-foreground">
                系统通知：{{ dataStore.settings.notificationPermission === 'granted' ? '已开启' : dataStore.settings.notificationPermission === 'denied' ? '未开启' : '未知' }}
              </span>
              <QdButton variant="secondary" size="sm" @click="testNotification">
                <Bell class="w-3.5 h-3.5" />
                <span>发送测试通知</span>
              </QdButton>
            </div>
          </div>
        </template>

        <!-- Clipboard -->
        <template v-else-if="appStore.activeSettingsSection === 'clipboard'">
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div>
                <div class="font-medium text-foreground">记录剪贴板历史</div>
                <div class="text-[11px] text-muted-foreground">自动保存复制的文本内容</div>
              </div>
              <QdSwitch
                :model-value="dataStore.settings.clipboardEnabled"
                aria-label="记录剪贴板历史"
                @update:model-value="dataStore.updateSettings({ clipboardEnabled: $event, clipboardConsentGiven: true })"
              />
            </div>

            <div class="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
              <span class="font-medium text-foreground">历史保存上限</span>
              <QdSelect
                :model-value="String(dataStore.settings.clipboardHistoryLimit)"
                :options="clipboardLimitOptions"
                class="w-32"
                @update:model-value="dataStore.updateSettings({ clipboardHistoryLimit: Number($event) as 100 | 200 | 500 })"
              />
            </div>

            <div class="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
              <span class="font-medium text-foreground">全局搜索包含剪贴板</span>
              <QdSwitch
                :model-value="dataStore.settings.includeClipboardInGlobalSearch"
                aria-label="全局搜索包含剪贴板"
                @update:model-value="dataStore.updateSettings({ includeClipboardInGlobalSearch: $event })"
              />
            </div>

            <div class="pt-2 border-t border-border/60 space-y-1.5">
              <div class="font-medium text-foreground">排除应用</div>
              <div class="flex gap-1.5">
                <QdInput v-model="excludedAppInput" placeholder="输入应用名称" class="h-7 text-[12px]" />
                <QdButton variant="secondary" size="sm" @click="addExcludedApp">添加</QdButton>
              </div>
              <div class="flex flex-wrap gap-1">
                <span
                  v-for="app in dataStore.settings.clipboardExcludedApps"
                  :key="app"
                  class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-muted text-[11px]"
                >
                  {{ app }}
                  <button type="button" class="text-muted-foreground hover:text-destructive cursor-pointer" @click="removeExcludedApp(app)">×</button>
                </span>
              </div>
            </div>
          </div>
        </template>

        <!-- Global Selection & Translation -->
        <template v-else-if="appStore.activeSettingsSection === 'selection'">
          <div class="space-y-3.5">
            <div class="flex items-center justify-between gap-2">
              <div>
                <div class="font-medium text-foreground">全局划词工具栏</div>
                <div class="text-[12px] text-muted-foreground">在其他软件中选中文字后弹出快捷操作条</div>
              </div>
              <QdSwitch
                :model-value="dataStore.settings.globalSelectionEnabled"
                aria-label="全局划词工具栏"
                @update:model-value="toggleGlobalSelection"
              />
            </div>

            <div class="flex items-center justify-between gap-2 pt-2.5 border-t border-border/60">
              <span class="font-medium text-foreground">翻译源</span>
              <QdSelect
                :model-value="dataStore.settings.translationProvider"
                :options="translationProviderOptions"
                class="w-52 shrink-0 max-w-[65%]"
                @update:model-value="dataStore.updateSettings({ translationProvider: $event as AppSettings['translationProvider'] })"
              />
            </div>

            <div class="flex items-center justify-between gap-2 pt-2.5 border-t border-border/60">
              <span class="font-medium text-foreground">目标语言</span>
              <QdSelect
                :model-value="dataStore.settings.translationTargetLang"
                :options="translationTargetOptions"
                class="w-52 shrink-0 max-w-[65%]"
                @update:model-value="dataStore.updateSettings({ translationTargetLang: $event as 'auto' | 'zh' | 'en' })"
              />
            </div>

            <div v-if="dataStore.settings.translationProvider !== 'ai'" class="pt-2.5 border-t border-border/60 space-y-1.5">
              <label class="block text-[12px] text-muted-foreground">翻译网络代理（可选）</label>
              <QdInput :model-value="dataStore.settings.translationProxyUrl" placeholder="留空：系统代理；direct：直连" @update:model-value="dataStore.updateSettings({ translationProxyUrl: $event })" />
              <p class="text-[12px] text-muted-foreground">也可填写 HTTP 或 SOCKS5 代理，例如 http://127.0.0.1:7897。仅用于非 AI 翻译，不填写账号密码。</p>
            </div>
            <div v-if="['azure', 'deepl'].includes(dataStore.settings.translationProvider)" class="pt-2.5 border-t border-border/60 space-y-2">
              <label class="block text-[12px] text-muted-foreground">API Key（{{ translationKeySaved ? '已保存' : '未配置' }}）</label>
              <div class="flex gap-2">
                <QdInput v-model="translationKeyInput" type="password" placeholder="填写官方服务 API Key" class="flex-1 min-w-0" />
                <QdButton size="sm" :loading="translationKeyBusy" :disabled="!translationKeyInput.trim()" @click="saveTranslationKey()">保存</QdButton>
                <QdButton v-if="translationKeySaved" variant="ghost" size="sm" :disabled="translationKeyBusy" @click="saveTranslationKey(true)">清除</QdButton>
              </div>
              <QdInput v-if="dataStore.settings.translationProvider === 'azure'" :model-value="dataStore.settings.translationAzureRegion" placeholder="Azure 区域（如 eastus，按资源配置）" @update:model-value="dataStore.updateSettings({ translationAzureRegion: $event })" />
              <p class="text-[12px] text-muted-foreground">请使用官方免费层密钥；服务商可能限制注册地区及额度。密钥保存在系统凭据管理器，不随备份导出。</p>
            </div>
            <p v-if="['builtin', 'edge', 'youdao', 'mymemory', 'google'].includes(dataStore.settings.translationProvider)" class="text-[12px] text-muted-foreground">公开或旧版网页接口可能限流、失效；自动选择仅尝试 MyMemory 和 Google，不自动使用 AI。</p>
            <div
              v-if="dataStore.settings.translationProvider === 'custom'"
              class="pt-2.5 border-t border-border/60 space-y-1.5"
            >
              <label class="block text-[12px] text-muted-foreground">自定义翻译接口地址</label>
              <QdInput
                :model-value="dataStore.settings.customTranslationUrl"
                placeholder="https://example.com/translate?q={text}&to={to}"
                @update:model-value="dataStore.updateSettings({ customTranslationUrl: $event })"
              />
            </div>
            <div class="pt-2.5 border-t border-border/60 space-y-2">
              <QdButton variant="secondary" size="sm" :loading="translationTesting" @click="testTranslation">测试当前翻译源</QdButton>
              <div v-if="translationTestResult" class="text-[12px] whitespace-pre-wrap break-words select-text" :class="translationTestResult.ok ? 'text-success' : 'text-destructive'">{{ translationTestResult.message }}</div>
            </div>
          </div>
        </template>

        <!-- AI Settings -->
        <template v-else-if="appStore.activeSettingsSection === 'ai'">
          <div class="space-y-3">
            <div>
              <label class="block text-[11px] text-muted-foreground mb-1">接口地址</label>
              <QdInput
                :model-value="dataStore.settings.aiBaseUrl"
                placeholder="https://api.openai.com/v1"
                @update:model-value="dataStore.updateSettings({ aiBaseUrl: $event })"
              />
            </div>

            <div>
              <label class="block text-[11px] text-muted-foreground mb-1">
                API Key（{{ dataStore.hasAiKey ? '已保存' : '未配置' }}）
              </label>
              <QdInput
                v-model="apiKeyInput"
                type="password"
                placeholder="输入 API Key"
                aria-label="API Key"
              />
            </div>

            <div class="grid grid-cols-2 gap-2.5">
              <div>
                <label class="block text-[11px] text-muted-foreground mb-1">模型</label>
                <QdInput
                  :model-value="dataStore.settings.aiModel"
                  placeholder="gpt-4o-mini"
                  @update:model-value="dataStore.updateSettings({ aiModel: $event })"
                />
              </div>
              <div>
                <label class="block text-[11px] text-muted-foreground mb-1">超时时间（毫秒）</label>
                <QdInput
                  :model-value="String(dataStore.settings.aiTimeoutMs)"
                  type="number"
                  @update:model-value="dataStore.updateSettings({ aiTimeoutMs: Number($event) || 30000 })"
                />
              </div>
            </div>

            <div class="flex items-center gap-2 flex-wrap pt-1">
              <QdButton variant="primary" size="sm" @click="saveAiConfig">保存</QdButton>
              <QdButton variant="secondary" size="sm" :loading="testingAi" @click="handleTestAi">测试连接</QdButton>
              <QdButton v-if="dataStore.hasAiKey" variant="ghost" size="sm" class="text-destructive" @click="clearAiKey">清除</QdButton>
            </div>

            <p
              v-if="aiTestResult"
              class="text-[11px] leading-[16px]"
              :class="aiTestResult.ok ? 'text-success' : 'text-destructive'"
            >
              {{ aiTestResult.message }}
            </p>
          </div>
        </template>

        <!-- Data & Privacy -->
        <template v-else-if="appStore.activeSettingsSection === 'data'">
          <div class="space-y-3">
            <div class="p-3 bg-card border border-border rounded-[var(--radius)] space-y-2">
              <div class="font-medium text-foreground">备份与导出</div>
              <p class="text-[11px] text-muted-foreground">
                上次备份：{{ dataStore.settings.lastBackupAt ? new Date(dataStore.settings.lastBackupAt).toLocaleString() : '暂无' }}
              </p>
              <label class="flex items-center gap-1.5 text-[11px] text-foreground cursor-pointer">
                <input v-model="includeClipboardInBackup" type="checkbox" class="accent-[var(--primary)]" />
                <span>备份时包含剪贴板历史</span>
              </label>
              <div class="flex items-center gap-1.5 flex-wrap">
                <QdButton variant="secondary" size="sm" @click="exportAllMarkdown">
                  <Download class="w-3.5 h-3.5" />
                  <span>导出笔记</span>
                </QdButton>
                <QdButton variant="primary" size="sm" @click="exportFullBackup">
                  <Download class="w-3.5 h-3.5" />
                  <span>导出备份</span>
                </QdButton>
                <QdButton variant="secondary" size="sm" @click="fileInputRef?.click()">
                  <Upload class="w-3.5 h-3.5" />
                  <span>恢复备份</span>
                </QdButton>
                <input ref="fileInputRef" type="file" accept=".json" class="hidden" @change="onRestoreFileChange" />
              </div>
            </div>

            <div class="p-3 bg-card border border-border rounded-[var(--radius)] flex items-center justify-between gap-2">
              <div>
                <div class="font-medium text-foreground">归档与回收站</div>
                <div class="text-[11px] text-muted-foreground">
                  已归档 {{ dataStore.archivedNotes.length }} 项 · 回收站 {{ dataStore.trashedItems.length }} 项
                </div>
              </div>
              <div class="flex items-center gap-1.5">
                <QdButton variant="secondary" size="sm" @click="appStore.openArchiveOrTrash('archive')">
                  <Archive class="w-3.5 h-3.5" />
                  <span>归档</span>
                </QdButton>
                <QdButton variant="secondary" size="sm" @click="appStore.openArchiveOrTrash('trash')">
                  <Trash2 class="w-3.5 h-3.5" />
                  <span>回收站</span>
                </QdButton>
              </div>
            </div>
          </div>
        </template>

        <!-- About & Built-in Auto Updater -->
        <template v-else-if="appStore.activeSettingsSection === 'about'">
          <div class="space-y-3">
            <div class="p-3 bg-card border border-border rounded-[var(--radius)] space-y-1">
              <div class="text-[14px] font-semibold text-foreground">QuickDesk</div>
              <div class="text-[12px] text-muted-foreground">版本 0.1.27</div>
              <p class="text-[12px] text-muted-foreground leading-[18px]">
                轻量、快速的个人桌面笔记与效率工具。
              </p>
            </div>

            <div class="p-3 bg-card border border-border rounded-[var(--radius)] space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div>
                  <div class="font-medium text-foreground">软件更新</div>
                  <div class="text-[11px] text-muted-foreground">
                    启动、恢复窗口及定期自动检查更新
                  </div>
                </div>
                <QdButton
                  variant="secondary"
                  size="sm"
                  :loading="updaterStatus === 'checking'"
                  :disabled="updaterStatus === 'downloading' || updaterStatus === 'installing'"
                  @click="checkForAppUpdate(false)"
                >
                  <RefreshCw class="w-3.5 h-3.5" />
                  <span>检查更新</span>
                </QdButton>
              </div>

              <div v-if="updaterStatus === 'up_to_date'" class="text-[11px] text-success">
                当前已是最新版本
              </div>

              <div v-if="updaterStatus === 'error' && updaterError" class="text-[11px] text-destructive">
                {{ updaterError }}
              </div>

              <div v-if="availableUpdate" class="pt-2 border-t border-border/70 space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[12px] font-medium text-primary">
                    发现新版本 v{{ availableUpdate.version }}
                  </span>
                  <QdButton
                    variant="primary"
                    size="sm"
                    :loading="updaterStatus === 'downloading' || updaterStatus === 'installing'"
                    @click="downloadAndInstallUpdate()"
                  >
                    <Download class="w-3.5 h-3.5" />
                    <span>
                      {{
                        updaterStatus === 'downloading'
                          ? `下载中 ${downloadProgress}%`
                          : updaterStatus === 'installing'
                            ? '正在更新…'
                            : '立即更新'
                      }}
                    </span>
                  </QdButton>
                </div>

                <div
                  v-if="updaterStatus === 'downloading' || updaterStatus === 'installing'"
                  class="w-full h-1.5 bg-muted rounded-full overflow-hidden"
                >
                  <div
                    class="h-full bg-primary transition-all duration-150"
                    :style="{ width: `${downloadProgress}%` }"
                  />
                </div>

                <p
                  v-if="availableUpdate.body"
                  class="text-[11px] text-muted-foreground whitespace-pre-wrap max-h-24 overflow-y-auto"
                >
                  {{ availableUpdate.body }}
                </p>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="restoreConfirmOpen"
      title="恢复备份"
      :description="pendingRestoreSummary"
      confirm-label="确认恢复"
      destructive
      @confirm="confirmRestore"
    />
  </div>
</template>
