<script setup lang="ts">
import { ref } from 'vue'
import { Download, Upload, Trash2, Archive, Bell, RotateCcw, RefreshCw } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdSwitch from '@/components/ui/QdSwitch.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore, createDefaultSettings } from '@/stores/useDataStore'
import { nativeBridge } from '@/services/bridge'
import { testAiConnection, type AiTestResult } from '@/services/aiClient'
import {
  availableUpdate,
  checkForAppUpdate,
  downloadAndInstallUpdate,
  downloadProgress,
  updaterError,
  updaterStatus,
} from '@/services/updater'
import type { BackupPayload } from '@/types/models'

const appStore = useAppStore()
const dataStore = useDataStore()

const sections = [
  { id: 'general', label: '通用' },
  { id: 'shortcuts', label: '快捷键' },
  { id: 'appearance', label: '外观' },
  { id: 'reminders', label: '提醒' },
  { id: 'clipboard', label: '剪贴板' },
  { id: 'ai', label: 'AI 助手' },
  { id: 'data', label: '数据与隐私' },
  { id: 'about', label: '关于' },
] as const

// AI settings local state
const apiKeyInput = ref('')
const testingAi = ref(false)
const aiTestResult = ref<AiTestResult | null>(null)

// Backup / Restore state
const includeClipboardInBackup = ref(false)
const restoreConfirmOpen = ref(false)
const pendingRestorePayload = ref<BackupPayload | null>(null)
const pendingRestoreSummary = ref('')
const fileInputRef = ref<HTMLInputElement | null>(null)

// Excluded app input
const excludedAppInput = ref('')

async function toggleStartup(val: boolean) {
  const res = await nativeBridge.setAutostart(val)
  if (!res.ok) {
    appStore.showToast(res.error || '设置开机启动失败，已恢复原状态', { variant: 'destructive' })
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
          accelerator,
          status: res.ok ? ('ok' as const) : ('conflict' as const),
          conflictMessage: res.ok ? undefined : res.error || '快捷键已被其他程序占用',
        }
      : s
  )
  dataStore.updateSettings({ shortcuts: next })
  appStore.showToast(res.ok ? '快捷键已保存' : '快捷键冲突，请更换组合键', {
    variant: res.ok ? 'success' : 'warning',
  })
}

function resetShortcuts() {
  const defaults = createDefaultSettings().shortcuts
  dataStore.updateSettings({ shortcuts: defaults })
  appStore.showToast('已恢复默认快捷键')
}

async function testNotification() {
  const res = await nativeBridge.sendSystemNotification(
    'QuickDesk · 提醒测试',
    dataStore.settings.reminderNotificationPreview
      ? '这是一条测试通知，系统通知工作正常。'
      : '隐私模式已开启：通知正文已隐藏。'
  )
  dataStore.updateSettings({
    notificationPermission: res.ok ? 'granted' : 'denied',
  })
  appStore.showToast(res.ok ? '已发送系统测试通知' : res.reason || '无法发送系统通知', {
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
    if (dataStore.hasAiKey) {
      appStore.showToast('AI 配置已保存（密钥安全存储，不会导出）', { variant: 'success' })
    } else {
      appStore.showToast('已保存接口地址与模型，请填写 API Key 后再使用 AI', { variant: 'info' })
    }
  } catch (err) {
    appStore.showToast(
      `保存 API Key 失败：${err instanceof Error ? err.message : String(err)}`,
      { variant: 'destructive' }
    )
  }
}

async function clearAiKey() {
  await dataStore.saveAiKey('')
  apiKeyInput.value = ''
  aiTestResult.value = null
  appStore.showToast('已清除保存的 API Key')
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
  const chunks = dataStore.activeNotes.map(
    (n) => `# ${n.title}\n\n${n.markdown}\n\n---\n`
  )
  const blob = new Blob([chunks.join('\n') || '# QuickDesk 笔记导出\n'], {
    type: 'text/markdown;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `quickdesk-notes-${new Date().toISOString().slice(0, 10)}.md`
  a.click()
  URL.revokeObjectURL(url)
  appStore.showToast(`已导出 ${dataStore.activeNotes.length} 篇笔记`)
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
  appStore.showToast('已导出全量备份（不含 API 密钥）', { variant: 'success' })
}

function onRestoreFileChange(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result)) as BackupPayload
      if (!Array.isArray(parsed.notes)) throw new Error('无效备份')
      pendingRestorePayload.value = parsed
      pendingRestoreSummary.value = `文件「${file.name}」包含 ${parsed.notes.length} 篇笔记、${parsed.tasks?.length || 0} 条待办、${parsed.reminders?.length || 0} 条提醒。恢复将覆盖当前本地数据（API 密钥不受影响）。`
      restoreConfirmOpen.value = true
    } catch {
      appStore.showToast('无法解析该备份文件，当前数据未受影响', { variant: 'destructive' })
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
    appStore.showToast('备份已恢复', { variant: 'success' })
  } catch (err) {
    appStore.showToast(err instanceof Error ? err.message : '恢复失败', { variant: 'destructive' })
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      title="设置"
      show-back
      back-label="关闭设置并恢复原窗口"
      @back="appStore.closeSettings()"
    />

    <div class="flex-1 min-h-0 flex gap-3 overflow-hidden">
      <!-- Left Category Sidebar (116px, W05) -->
      <aside class="w-[116px] shrink-0 overflow-y-auto border-r border-border pr-2 space-y-0.5">
        <button
          v-for="s in sections"
          :key="s.id"
          type="button"
          class="w-full h-7 px-2 rounded-[var(--radius)] text-left text-[12px] transition-colors cursor-pointer"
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
      <div class="flex-1 min-w-0 overflow-y-auto pr-1 space-y-3 text-[12px]">
        <!-- General (U19) -->
        <template v-if="appStore.activeSettingsSection === 'general'">
          <div class="flex items-center justify-between gap-2 py-1">
            <div>
              <div class="font-medium text-foreground">开机自动启动</div>
              <div class="text-[11px] text-muted-foreground">系统登录后常驻托盘，按快捷键随时呼出</div>
            </div>
            <QdSwitch :model-value="dataStore.settings.launchAtStartup" aria-label="开机自动启动" @update:model-value="toggleStartup" />
          </div>

          <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
            <div>
              <div class="font-medium text-foreground">失焦自动隐藏</div>
              <div class="text-[11px] text-muted-foreground">默认关闭，避免干扰跨应用拖拽</div>
            </div>
            <QdSwitch
              :model-value="dataStore.settings.autoHideOnBlur"
              aria-label="失焦自动隐藏"
              @update:model-value="dataStore.updateSettings({ autoHideOnBlur: $event })"
            />
          </div>

          <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
            <span class="font-medium text-foreground">保存后行为</span>
            <select
              :value="dataStore.settings.afterSaveBehavior"
              class="h-7 px-2 bg-card border border-input rounded-[var(--radius)] text-foreground"
              @change="dataStore.updateSettings({ afterSaveBehavior: ($event.target as HTMLSelectElement).value as 'stay' | 'hide' })"
            >
              <option value="stay">留在输入框继续记录</option>
              <option value="hide">隐藏窗口并返回原应用</option>
            </select>
          </div>

          <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
            <span class="font-medium text-foreground">呼出默认位置</span>
            <select
              :value="dataStore.settings.windowPosition"
              class="h-7 px-2 bg-card border border-input rounded-[var(--radius)] text-foreground"
              @change="dataStore.updateSettings({ windowPosition: ($event.target as HTMLSelectElement).value as 'center' | 'last' })"
            >
              <option value="center">当前屏幕居中</option>
              <option value="last">记住上次位置</option>
            </select>
          </div>
        </template>

        <!-- Shortcuts (U19) -->
        <template v-else-if="appStore.activeSettingsSection === 'shortcuts'">
          <div class="space-y-2">
            <div
              v-for="sc in dataStore.settings.shortcuts"
              :key="sc.id"
              class="p-2 bg-card border border-border rounded-[var(--radius)] space-y-1"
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
                冲突：{{ sc.conflictMessage }}（建议改为 Ctrl+Alt+Space）
              </div>
            </div>
            <QdButton variant="secondary" size="sm" @click="resetShortcuts">
              <RotateCcw class="w-3.5 h-3.5" />
              <span>恢复默认快捷键</span>
            </QdButton>
          </div>
        </template>

        <!-- Appearance (U19 — Strictly Editorial Paper Light / Dark / System) -->
        <template v-else-if="appStore.activeSettingsSection === 'appearance'">
          <div class="space-y-2.5">
            <div>
              <div class="font-medium text-foreground mb-1.5">主题外观（Editorial Paper）</div>
              <div class="grid grid-cols-3 gap-1.5">
                <QdButton
                  v-for="opt in [
                    { id: 'light', label: '浅色纸白' },
                    { id: 'dark', label: '深色墨绿' },
                    { id: 'system', label: '跟随系统' },
                  ]"
                  :key="opt.id"
                  :variant="dataStore.settings.theme === opt.id ? 'primary' : 'secondary'"
                  size="sm"
                  @click="dataStore.updateSettings({ theme: opt.id as 'light' | 'dark' | 'system' })"
                >
                  {{ opt.label }}
                </QdButton>
              </div>
            </div>

            <div class="pt-2 border-t border-border/60">
              <div class="font-medium text-foreground mb-1.5">界面紧凑度</div>
              <div class="grid grid-cols-2 gap-1.5">
                <QdButton
                  :variant="dataStore.settings.density === 'standard' ? 'primary' : 'secondary'"
                  size="sm"
                  @click="dataStore.updateSettings({ density: 'standard' })"
                >
                  标准（默认）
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

        <!-- Reminders (U20) -->
        <template v-else-if="appStore.activeSettingsSection === 'reminders'">
          <div class="space-y-2.5">
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[11px] text-muted-foreground mb-1">「今晚」预设时间</label>
                <input
                  :value="dataStore.settings.reminderTonightTime"
                  type="time"
                  class="w-full h-8 px-2 bg-card border border-input rounded-[var(--radius)] tabular-nums"
                  @change="dataStore.updateSettings({ reminderTonightTime: ($event.target as HTMLInputElement).value })"
                />
              </div>
              <div>
                <label class="block text-[11px] text-muted-foreground mb-1">「明早」预设时间</label>
                <input
                  :value="dataStore.settings.reminderTomorrowMorningTime"
                  type="time"
                  class="w-full h-8 px-2 bg-card border border-input rounded-[var(--radius)] tabular-nums"
                  @change="dataStore.updateSettings({ reminderTomorrowMorningTime: ($event.target as HTMLInputElement).value })"
                />
              </div>
            </div>

            <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
              <div>
                <div class="font-medium text-foreground">通知显示正文预览</div>
                <div class="text-[11px] text-muted-foreground">关闭后锁屏通知仅显示提醒到达提示</div>
              </div>
              <QdSwitch
                :model-value="dataStore.settings.reminderNotificationPreview"
                aria-label="通知显示正文预览"
                @update:model-value="dataStore.updateSettings({ reminderNotificationPreview: $event })"
              />
            </div>

            <div class="pt-1 border-t border-border/60 flex items-center justify-between">
              <span class="text-muted-foreground">
                通知权限状态：{{ dataStore.settings.notificationPermission === 'granted' ? '已授权' : dataStore.settings.notificationPermission === 'denied' ? '未开启' : '待检测' }}
              </span>
              <QdButton variant="secondary" size="sm" @click="testNotification">
                <Bell class="w-3.5 h-3.5" />
                <span>发送测试通知</span>
              </QdButton>
            </div>
          </div>
        </template>

        <!-- Clipboard (U20) -->
        <template v-else-if="appStore.activeSettingsSection === 'clipboard'">
          <div class="space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <div>
                <div class="font-medium text-foreground">监听系统剪贴板变化</div>
                <div class="text-[11px] text-muted-foreground">仅记录纯文本变化，不截获键盘输入</div>
              </div>
              <QdSwitch
                :model-value="dataStore.settings.clipboardEnabled"
                aria-label="监听剪贴板"
                @update:model-value="dataStore.updateSettings({ clipboardEnabled: $event, clipboardConsentGiven: true })"
              />
            </div>

            <div class="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
              <span class="font-medium text-foreground">普通历史上限（收藏独立保留 200 条）</span>
              <select
                :value="dataStore.settings.clipboardHistoryLimit"
                class="h-7 px-2 bg-card border border-input rounded-[var(--radius)] tabular-nums"
                @change="dataStore.updateSettings({ clipboardHistoryLimit: Number(($event.target as HTMLSelectElement).value) as 100 | 200 | 500 })"
              >
                <option :value="100">100 条</option>
                <option :value="200">200 条（默认）</option>
                <option :value="500">500 条</option>
              </select>
            </div>

            <div class="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
              <span class="font-medium text-foreground">允许全局搜索包含剪贴板</span>
              <QdSwitch
                :model-value="dataStore.settings.includeClipboardInGlobalSearch"
                aria-label="全局搜索包含剪贴板"
                @update:model-value="dataStore.updateSettings({ includeClipboardInGlobalSearch: $event })"
              />
            </div>

            <div class="pt-2 border-t border-border/60 space-y-1.5">
              <div class="font-medium text-foreground">敏感应用排除列表（尽力识别来源）</div>
              <div class="flex gap-1.5">
                <QdInput v-model="excludedAppInput" placeholder="例如：KeePass" class="h-7 text-[12px]" />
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

        <!-- AI Settings (U20) -->
        <template v-else-if="appStore.activeSettingsSection === 'ai'">
          <div class="space-y-2.5">
            <div>
              <label class="block text-[11px] text-muted-foreground mb-1">API Base URL（兼容 OpenAI Chat Completions）</label>
              <QdInput
                :model-value="dataStore.settings.aiBaseUrl"
                placeholder="https://api.openai.com/v1"
                @update:model-value="dataStore.updateSettings({ aiBaseUrl: $event })"
              />
            </div>

            <div>
              <label class="block text-[11px] text-muted-foreground mb-1">
                API Key（{{ dataStore.hasAiKey ? '已安全保存，留空则保持不变' : '未配置' }}）
              </label>
              <QdInput
                v-model="apiKeyInput"
                type="password"
                placeholder="sk-..."
                aria-label="API Key"
              />
            </div>

            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[11px] text-muted-foreground mb-1">模型名称</label>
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
              <QdButton variant="primary" size="sm" @click="saveAiConfig">保存配置</QdButton>
              <QdButton variant="secondary" size="sm" :loading="testingAi" @click="handleTestAi">测试连接</QdButton>
              <QdButton v-if="dataStore.hasAiKey" variant="ghost" size="sm" class="text-destructive" @click="clearAiKey">清除密钥</QdButton>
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

        <!-- Data & Privacy (U21) -->
        <template v-else-if="appStore.activeSettingsSection === 'data'">
          <div class="space-y-2.5">
            <div class="p-2.5 bg-card border border-border rounded-[var(--radius)] space-y-2">
              <div class="font-medium text-foreground">导出与备份</div>
              <p class="text-[11px] text-muted-foreground">
                最近备份：{{ dataStore.settings.lastBackupAt ? new Date(dataStore.settings.lastBackupAt).toLocaleString() : '尚未备份' }}。导出文件绝不包含 AI 密钥。
              </p>
              <label class="flex items-center gap-1.5 text-[11px] text-foreground cursor-pointer">
                <input v-model="includeClipboardInBackup" type="checkbox" class="accent-[var(--primary)]" />
                <span>全量备份包含剪贴板历史（默认不包含）</span>
              </label>
              <div class="flex items-center gap-1.5 flex-wrap">
                <QdButton variant="secondary" size="sm" @click="exportAllMarkdown">
                  <Download class="w-3.5 h-3.5" />
                  <span>导出 Markdown</span>
                </QdButton>
                <QdButton variant="primary" size="sm" @click="exportFullBackup">
                  <Download class="w-3.5 h-3.5" />
                  <span>全量 JSON 备份</span>
                </QdButton>
                <QdButton variant="secondary" size="sm" @click="fileInputRef?.click()">
                  <Upload class="w-3.5 h-3.5" />
                  <span>从备份恢复</span>
                </QdButton>
                <input ref="fileInputRef" type="file" accept=".json" class="hidden" @change="onRestoreFileChange" />
              </div>
            </div>

            <div class="p-2.5 bg-card border border-border rounded-[var(--radius)] flex items-center justify-between gap-2">
              <div>
                <div class="font-medium text-foreground">归档与回收站</div>
                <div class="text-[11px] text-muted-foreground">
                  归档 {{ dataStore.archivedNotes.length }} 项 · 回收站 {{ dataStore.trashedItems.length }} 项（保留 30 天）
                </div>
              </div>
              <div class="flex items-center gap-1">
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
          <div class="space-y-2.5">
            <div class="p-3 bg-card border border-border rounded-[var(--radius)] space-y-1.5">
              <div class="text-[14px] font-semibold text-foreground">QuickDesk · Windows 随手记</div>
              <div class="text-[11px] text-muted-foreground">当前版本 V0.1.2 · Editorial Paper 设计语言</div>
              <p class="text-[12px] text-muted-foreground leading-[18px]">
                本地优先、快捷呼出、低干扰的个人工作便笺。笔记、待办、提醒、日历与剪贴板均支持完全离线使用。
              </p>
            </div>

            <div class="p-3 bg-card border border-border rounded-[var(--radius)] space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div>
                  <div class="font-medium text-foreground">应用自动更新（就地安装）</div>
                  <div class="text-[11px] text-muted-foreground">
                    启动时静默检查 GitHub Releases 最新版本，确认后自动下载并重启更新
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
                当前已是最新版本。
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
                            ? '正在安装并重启…'
                            : '下载并就地更新'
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
      title="确认从备份恢复数据"
      :description="pendingRestoreSummary"
      confirm-label="确认恢复"
      destructive
      @confirm="confirmRestore"
    />
  </div>
</template>
