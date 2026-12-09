<script setup lang="ts">
import { ref } from 'vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdSwitch from '@/components/ui/QdSwitch.vue'
import { useDataStore } from '@/stores/useDataStore'
import { nativeBridge } from '@/services/bridge'

const dataStore = useDataStore()

const enableClipboard = ref(false)
const enableStartup = ref(false)

async function finishFirstRun() {
  if (enableStartup.value) {
    await nativeBridge.setAutostart(true)
  }
  dataStore.updateSettings({
    firstRunCompleted: true,
    clipboardConsentGiven: true,
    clipboardEnabled: enableClipboard.value,
    launchAtStartup: enableStartup.value,
  })
}
</script>

<template>
  <div
    v-if="dataStore.initialized && !dataStore.settings.firstRunCompleted"
    class="fixed inset-0 z-50 bg-background/95 flex items-center justify-center p-4"
  >
    <div class="w-full max-w-[380px] p-4 rounded-[var(--app-popover-radius)] bg-card border border-border shadow-md space-y-3">
      <div>
        <h2 class="text-[15px] font-semibold text-foreground">欢迎使用 QuickDesk</h2>
        <p class="mt-1 text-[12px] text-muted-foreground">
          默认使用 <kbd class="px-1 py-0.5 rounded bg-muted font-mono text-[11px]">Alt+Space</kbd> 呼出窗口，关闭窗口将隐藏到系统托盘。AI 为可选能力，无需配置即可离线使用。
        </p>
      </div>

      <div class="space-y-2 text-[12px]">
        <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
          <div>
            <div class="font-medium text-foreground">开启本地剪贴板历史</div>
            <div class="text-[11px] text-muted-foreground">可能采集已复制文本，可随时暂停</div>
          </div>
          <QdSwitch v-model="enableClipboard" aria-label="开启剪贴板历史" />
        </div>

        <div class="flex items-center justify-between gap-2 py-1 border-t border-border/60">
          <div>
            <div class="font-medium text-foreground">开机自动启动</div>
            <div class="text-[11px] text-muted-foreground">默认关闭，可随时在设置中调整</div>
          </div>
          <QdSwitch v-model="enableStartup" aria-label="开机自动启动" />
        </div>
      </div>

      <div class="flex justify-end pt-1">
        <QdButton variant="primary" size="sm" @click="finishFirstRun">
          开始记录
        </QdButton>
      </div>
    </div>
  </div>
</template>
