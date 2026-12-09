<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Clock } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import QdButton from '@/components/ui/QdButton.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { useImeGuard } from '@/utils/ime'
import {
  computeReminderPreset,
  formatLocalDate,
  formatReminderDisplay,
  formatTimeHHmm,
  type ReminderPresetKey,
} from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()
const { onCompositionStart, onCompositionEnd, shouldIgnoreKey } = useImeGuard()

const editingReminder = computed(() =>
  appStore.activeReminderId
    ? dataStore.reminders.find((r) => r.id === appStore.activeReminderId && !r.deletedAt) || null
    : null
)

const content = ref('')
const selectedFireAtUtc = ref('')
const showCustom = ref(false)
const customDate = ref('')
const customTime = ref('')
const errorMsg = ref<string | null>(null)
const contentRef = ref<HTMLTextAreaElement | null>(null)

const presets = computed(() => {
  const opts = {
    tonightTime: dataStore.settings.reminderTonightTime,
    tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
  }
  const keys: ReminderPresetKey[] = ['15m', '30m', '1h', 'tonight', 'tomorrow_morning']
  return keys.map((k) => computeReminderPreset(k, opts))
})

function syncFromState() {
  errorMsg.value = null
  showCustom.value = false
  if (editingReminder.value) {
    content.value = editingReminder.value.content
    selectedFireAtUtc.value = editingReminder.value.fireAtUtc
    const dt = new Date(editingReminder.value.fireAtUtc)
    customDate.value = formatLocalDate(dt)
    customTime.value = formatTimeHHmm(dt)
  } else {
    content.value = appStore.activeReminderDraftText || ''
    const def = computeReminderPreset('1h', {
      tonightTime: dataStore.settings.reminderTonightTime,
      tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
    })
    selectedFireAtUtc.value = def.fireAtUtc
    customDate.value = formatLocalDate(def.fireAt)
    customTime.value = formatTimeHHmm(def.fireAt)
  }
}

watch(() => [appStore.activeReminderId, appStore.activeReminderDraftText], syncFromState, {
  immediate: true,
})

onMounted(() => {
  void nextTick(() => contentRef.value?.focus())
})

const displaySelectedTime = computed(() =>
  selectedFireAtUtc.value ? formatReminderDisplay(selectedFireAtUtc.value) : '未选择'
)

function selectPreset(preset: ReturnType<typeof computeReminderPreset>) {
  errorMsg.value = null
  showCustom.value = false
  selectedFireAtUtc.value = preset.fireAtUtc

  // U08 rule: when creating new reminder & content is non-empty, clicking a preset submits immediately
  if (!editingReminder.value && content.value.trim().length > 0) {
    submitReminder()
  } else if (!content.value.trim()) {
    void nextTick(() => contentRef.value?.focus())
  }
}

function applyCustomTime() {
  errorMsg.value = null
  if (!customDate.value || !customTime.value) {
    errorMsg.value = '请选择完整的日期和时间'
    return
  }
  const [y, m, d] = customDate.value.split('-').map(Number)
  const [hh, mm] = customTime.value.split(':').map(Number)
  const dt = new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0)
  if (Number.isNaN(dt.getTime())) {
    errorMsg.value = '时间格式无效'
    return
  }
  if (dt.getTime() <= Date.now()) {
    errorMsg.value = '不能设置过去的时间，请选择未来的时刻'
    return
  }
  selectedFireAtUtc.value = dt.toISOString()
  showCustom.value = false
}

function submitReminder() {
  errorMsg.value = null
  const text = content.value.trim()
  if (!text) {
    errorMsg.value = '请输入提醒内容'
    contentRef.value?.focus()
    return
  }
  if (!selectedFireAtUtc.value || new Date(selectedFireAtUtc.value).getTime() <= Date.now()) {
    errorMsg.value = '不能保存过去的时间，请重新选择'
    return
  }

  try {
    if (editingReminder.value) {
      dataStore.updateReminder(editingReminder.value.id, {
        content: text,
        fireAtUtc: selectedFireAtUtc.value,
      })
      appStore.showToast(`已更新提醒时间：${formatReminderDisplay(selectedFireAtUtc.value)}`)
    } else {
      const created = dataStore.createReminder({
        content: text,
        fireAtUtc: selectedFireAtUtc.value,
        targetType: appStore.activeReminderTarget.targetType,
        targetId: appStore.activeReminderTarget.targetId,
      })
      appStore.registerUndo(
        '创建提醒',
        () => dataStore.softDeleteReminder(created.id),
        `已设置 ${formatReminderDisplay(created.fireAtUtc)} 提醒`
      )
    }
    appStore.navigateTab('reminders')
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '保存提醒失败'
  }
}

function onKeydown(e: KeyboardEvent) {
  if (shouldIgnoreKey(e)) return
  if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
    e.preventDefault()
    submitReminder()
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      :title="editingReminder ? '编辑提醒' : '新建提醒'"
      show-back
      back-label="返回提醒列表"
      @back="appStore.navigateTab('reminders')"
    />

    <div class="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-0.5">
      <textarea
        ref="contentRef"
        v-model="content"
        rows="2"
        placeholder="需要提醒什么？"
        class="w-full min-h-[56px] p-2 text-[13px] leading-[19px] bg-card border border-input focus:border-ring rounded-[var(--radius)] text-foreground placeholder:text-muted-foreground outline-none resize-none"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
        @keydown="onKeydown"
      />

      <div>
        <div class="text-[11px] leading-[16px] text-muted-foreground mb-1.5">什么时候提醒？</div>
        <!-- 3x2 Preset Grid (U08) -->
        <div class="grid grid-cols-3 gap-1.5">
          <QdButton
            v-for="p in presets"
            :key="p.key"
            variant="secondary"
            size="sm"
            class="justify-center"
            :class="selectedFireAtUtc === p.fireAtUtc ? 'bg-accent text-accent-foreground border-primary/50' : ''"
            @click="selectPreset(p)"
          >
            {{ p.label }}
          </QdButton>
          <QdButton
            variant="secondary"
            size="sm"
            class="justify-center"
            :class="showCustom ? 'bg-accent text-accent-foreground border-primary/50' : ''"
            @click="showCustom = !showCustom"
          >
            自定义
          </QdButton>
        </div>
      </div>

      <!-- Custom Date + HH:mm picker -->
      <div
        v-if="showCustom"
        class="p-2 bg-popover border border-border rounded-[var(--radius)] flex items-center gap-1.5 flex-wrap"
      >
        <input
          v-model="customDate"
          type="date"
          aria-label="提醒日期"
          class="h-7 px-1.5 text-[12px] bg-card border border-input rounded-[var(--radius)] text-foreground tabular-nums"
        />
        <input
          v-model="customTime"
          type="time"
          aria-label="提醒时间"
          class="h-7 px-1.5 text-[12px] bg-card border border-input rounded-[var(--radius)] text-foreground tabular-nums"
        />
        <QdButton variant="primary" size="sm" @click="applyCustomTime">
          确认时间
        </QdButton>
      </div>

      <p v-if="errorMsg" class="text-[11px] text-destructive">{{ errorMsg }}</p>
    </div>

    <!-- Bottom actual time preview & save -->
    <div class="shrink-0 pt-2 mt-1 border-t border-border flex items-center justify-between gap-2">
      <div class="inline-flex items-center gap-1 text-[12px] text-muted-foreground tabular-nums truncate">
        <Clock class="w-3.5 h-3.5 text-primary shrink-0" :stroke-width="1.75" />
        <span>实际时间：{{ displaySelectedTime }}</span>
      </div>
      <QdButton variant="primary" size="sm" @click="submitReminder">
        {{ editingReminder ? '保存修改' : '保存提醒' }}
      </QdButton>
    </div>
  </div>
</template>
