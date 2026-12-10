<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Clock, PanelLeftClose, PanelLeftOpen, Repeat, Sparkles, Trash2 } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import QdDatePicker from '@/components/ui/QdDatePicker.vue'
import QdTimePicker from '@/components/ui/QdTimePicker.vue'
import QdSelect from '@/components/ui/QdSelect.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { useImeGuard } from '@/utils/ime'
import type { ReminderRepeat } from '@/types/models'
import {
  computeReminderPreset,
  formatLocalDate,
  formatReminderDisplay,
  formatTimeHHmm,
  todayLocalDate,
  type ReminderPresetKey,
} from '@/utils/dateUtils'

const props = withDefaults(
  defineProps<{
    embedded?: boolean
    sidebarCollapsed?: boolean
  }>(),
  {
    embedded: false,
    sidebarCollapsed: false,
  }
)

const emit = defineEmits<{
  toggleSidebar: []
}>()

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
const customDate = ref<string | null>(todayLocalDate())
const customTime = ref('09:00')
const repeatRule = ref<ReminderRepeat>('none')
const errorMsg = ref<string | null>(null)
const contentRef = ref<HTMLTextAreaElement | null>(null)

const repeatOptions = [
  { value: 'none', label: '不重复' },
  { value: 'daily', label: '每天重复' },
  { value: 'weekdays', label: '每个工作日' },
  { value: 'weekly', label: '每周重复' },
]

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
  if (editingReminder.value) {
    content.value = editingReminder.value.content
    selectedFireAtUtc.value = editingReminder.value.fireAtUtc
    repeatRule.value = editingReminder.value.repeat ?? 'none'
    const dt = new Date(editingReminder.value.fireAtUtc)
    customDate.value = formatLocalDate(dt)
    customTime.value = formatTimeHHmm(dt)
  } else {
    content.value = appStore.activeReminderDraftText || ''
    repeatRule.value = 'none'
    const def = computeReminderPreset('1h', {
      tonightTime: dataStore.settings.reminderTonightTime,
      tomorrowMorningTime: dataStore.settings.reminderTomorrowMorningTime,
    })
    selectedFireAtUtc.value = def.fireAtUtc
    customDate.value = formatLocalDate(def.fireAt)
    customTime.value = formatTimeHHmm(def.fireAt)
  }
}

watch(
  () => [appStore.activeReminderId, appStore.creatingReminder, appStore.activeReminderDraftText],
  syncFromState,
  { immediate: true }
)

onMounted(() => {
  void nextTick(() => contentRef.value?.focus())
})

const displaySelectedTime = computed(() =>
  selectedFireAtUtc.value ? formatReminderDisplay(selectedFireAtUtc.value) : '未设置'
)

function selectPreset(preset: ReturnType<typeof computeReminderPreset>) {
  errorMsg.value = null
  selectedFireAtUtc.value = preset.fireAtUtc
  customDate.value = formatLocalDate(preset.fireAt)
  customTime.value = formatTimeHHmm(preset.fireAt)

  if (!editingReminder.value && content.value.trim().length > 0 && repeatRule.value === 'none') {
    submitReminder()
  } else if (!content.value.trim()) {
    void nextTick(() => contentRef.value?.focus())
  }
}

function applyCustomDateTime() {
  errorMsg.value = null
  if (!customDate.value || !customTime.value) return
  const [y, m, d] = customDate.value.split('-').map(Number)
  const [hh, mm] = customTime.value.split(':').map(Number)
  const dt = new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0)
  if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
    errorMsg.value = '请选择未来的提醒时间'
    return
  }
  selectedFireAtUtc.value = dt.toISOString()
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
    errorMsg.value = '请选择未来的提醒时间'
    return
  }

  try {
    if (editingReminder.value) {
      dataStore.updateReminder(editingReminder.value.id, {
        content: text,
        fireAtUtc: selectedFireAtUtc.value,
        repeat: repeatRule.value,
      })
      appStore.showToast('已保存')
    } else {
      const created = dataStore.createReminder({
        content: text,
        fireAtUtc: selectedFireAtUtc.value,
        repeat: repeatRule.value,
        targetType: appStore.activeReminderTarget.targetType,
        targetId: appStore.activeReminderTarget.targetId,
      })
      appStore.activeReminderId = created.id
      appStore.creatingReminder = false
      appStore.registerUndo(
        '已创建提醒',
        () => dataStore.softDeleteReminder(created.id),
        `已设置 ${formatReminderDisplay(created.fireAtUtc)} 提醒`
      )
    }
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : '保存失败'
  }
}

function closeDetail() {
  appStore.activeReminderId = null
  appStore.creatingReminder = false
}

function deleteCurrent() {
  if (!editingReminder.value) return
  dataStore.softDeleteReminder(editingReminder.value.id)
  appStore.showToast('已删除')
  closeDetail()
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
      back-label="返回列表"
      @back="closeDetail"
    >
      <template v-if="props.embedded" #leading>
        <QdTooltip :content="props.sidebarCollapsed ? '展开列表' : '收起列表'">
          <QdButton
            variant="ghost"
            size="icon"
            class="text-muted-foreground"
            @click="emit('toggleSidebar')"
          >
            <PanelLeftOpen v-if="props.sidebarCollapsed" class="w-[18px] h-[18px]" :stroke-width="1.75" />
            <PanelLeftClose v-else class="w-[18px] h-[18px]" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
      </template>
      <template #actions>
        <QdButton
          v-if="editingReminder"
          variant="ghost"
          size="icon"
          title="针对此提醒使用 AI"
          aria-label="AI 助手"
          @click="
            appStore.openAiPanel({
              mode: 'context',
              sourceType: 'reminder',
              sourceId: editingReminder.id,
              label: editingReminder.content.slice(0, 24),
              text: editingReminder.content,
            })
          "
        >
          <Sparkles class="w-4 h-4 text-primary" :stroke-width="1.75" />
        </QdButton>
        <QdButton
          v-if="editingReminder"
          variant="ghost"
          size="icon"
          title="删除"
          aria-label="删除"
          @click="deleteCurrent"
        >
          <Trash2 class="w-4 h-4 text-destructive" :stroke-width="1.75" />
        </QdButton>
      </template>
    </PageHeader>

    <div class="flex-1 min-h-0 overflow-y-auto space-y-4 pr-1">
      <textarea
        ref="contentRef"
        v-model="content"
        rows="3"
        placeholder="需要提醒什么…"
        class="w-full p-3 text-[14px] leading-[22px] bg-card border border-input/90 focus:border-ring rounded-[var(--radius)] text-foreground placeholder:text-muted-foreground outline-none resize-none shadow-2xs"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
        @keydown="onKeydown"
      />

      <!-- Quick Presets -->
      <div>
        <div class="text-[13px] text-muted-foreground mb-2">快捷时间</div>
        <div class="flex flex-wrap gap-2">
          <QdButton
            v-for="p in presets"
            :key="p.key"
            variant="secondary"
            size="sm"
            :class="selectedFireAtUtc === p.fireAtUtc ? 'bg-accent text-accent-foreground border-primary/50' : ''"
            @click="selectPreset(p)"
          >
            {{ p.label }}
          </QdButton>
        </div>
      </div>

      <!-- Custom Date & Time -->
      <div>
        <div class="text-[13px] text-muted-foreground mb-2">自定义时间</div>
        <div class="flex items-center gap-2.5 flex-wrap">
          <QdDatePicker
            v-model="customDate"
            :min-date="todayLocalDate()"
            @update:model-value="applyCustomDateTime"
          />
          <QdTimePicker
            v-model="customTime"
            @update:model-value="applyCustomDateTime"
          />
        </div>
      </div>

      <!-- Repeat Rule -->
      <div>
        <div class="text-[13px] text-muted-foreground mb-2 flex items-center gap-1.5">
          <Repeat class="w-3.5 h-3.5" :stroke-width="1.75" />
          <span>重复提醒</span>
        </div>
        <QdSelect
          v-model="repeatRule"
          :options="repeatOptions"
          aria-label="重复提醒"
          class="w-48"
        />
      </div>

      <p v-if="errorMsg" class="text-[13px] text-destructive">{{ errorMsg }}</p>
    </div>

    <div class="shrink-0 pt-3 mt-2 border-t border-border flex items-center justify-between gap-2">
      <div class="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground tabular-nums truncate">
        <Clock class="w-4 h-4 text-primary shrink-0" :stroke-width="1.75" />
        <span>{{ displaySelectedTime }}</span>
      </div>
      <QdButton variant="primary" size="md" @click="submitReminder">
        {{ editingReminder ? '保存' : '创建提醒' }}
      </QdButton>
    </div>
  </div>
</template>
