<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Plus,
  Bell,
  BellRing,
  CheckCircle2,
  MoreHorizontal,
  AlertTriangle,
} from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import FilterMenu from '@/components/common/FilterMenu.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { formatLocalDate, formatReminderDisplay, todayLocalDate } from '@/utils/dateUtils'
import type { Reminder } from '@/types/models'

const appStore = useAppStore()
const dataStore = useDataStore()

const filter = ref<'active' | 'done' | 'all'>('active')
const filterOptions = [
  { id: 'active', label: '有效提醒' },
  { id: 'done', label: '已处理' },
  { id: 'all', label: '全部' },
]

const today = computed(() => todayLocalDate())

const dueGroup = computed(() =>
  dataStore.activeReminders.filter((r) => r.status === 'due')
)

const todayGroup = computed(() =>
  dataStore.activeReminders.filter(
    (r) =>
      (r.status === 'scheduled' || r.status === 'snoozed') &&
      formatLocalDate(new Date(r.fireAtUtc)) === today.value
  )
)

const laterGroup = computed(() =>
  dataStore.activeReminders.filter(
    (r) =>
      (r.status === 'scheduled' || r.status === 'snoozed') &&
      formatLocalDate(new Date(r.fireAtUtc)) > today.value
  )
)

const handledGroup = computed(() =>
  dataStore.activeReminders.filter((r) => r.status === 'done' || r.status === 'cancelled')
)

const sections = computed(() => {
  const list: Array<{ key: string; title: string; items: Reminder[]; isDue?: boolean }> = []
  if (filter.value !== 'done') {
    if (dueGroup.value.length > 0) {
      list.push({ key: 'due', title: '已到期', items: dueGroup.value, isDue: true })
    }
    if (todayGroup.value.length > 0) {
      list.push({ key: 'today', title: '今天', items: todayGroup.value })
    }
    if (laterGroup.value.length > 0) {
      list.push({ key: 'later', title: '以后', items: laterGroup.value })
    }
  }
  if (filter.value !== 'active' && handledGroup.value.length > 0) {
    list.push({ key: 'handled', title: '已处理', items: handledGroup.value })
  }
  return list
})

function menuForReminder(r: Reminder): DropdownActionItem[] {
  const isDone = r.status === 'done' || r.status === 'cancelled'
  return [
    ...(!isDone
      ? [
          { id: 'snooze', label: '稍后 10 分钟' },
          { id: 'edit', label: '修改时间' },
          { id: 'done', label: '标为已完成' },
          { id: 'cancel', label: '取消提醒', dividerBefore: true },
        ]
      : [{ id: 'edit', label: '重新设置时间' }]),
    { id: 'delete', label: '删除', destructive: true, dividerBefore: true },
  ]
}

function handleAction(r: Reminder, actionId: string) {
  if (actionId === 'snooze') {
    dataStore.snoozeReminder(r.id, 10)
    appStore.showToast('已延后 10 分钟提醒')
  } else if (actionId === 'edit') {
    appStore.openReminderForm({ reminderId: r.id })
  } else if (actionId === 'done') {
    dataStore.markReminderDone(r.id)
    appStore.showToast('提醒已标为完成')
  } else if (actionId === 'cancel') {
    dataStore.cancelReminder(r.id)
    appStore.showToast('提醒已取消')
  } else if (actionId === 'delete') {
    dataStore.softDeleteReminder(r.id)
    appStore.showToast('提醒已移至回收站')
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader title="提醒">
      <template #actions>
        <FilterMenu v-model="filter" :options="filterOptions" />
        <QdButton variant="primary" size="sm" @click="appStore.openReminderForm()">
          <Plus class="w-3.5 h-3.5" :stroke-width="1.75" />
          <span>新建</span>
        </QdButton>
      </template>
    </PageHeader>

    <!-- U07: Non-blocking system notification permission notice -->
    <div
      v-if="dataStore.settings.notificationPermission === 'denied'"
      class="shrink-0 mb-2 px-2.5 py-1.5 rounded-[var(--radius)] bg-warning/10 border border-warning/30 flex items-center justify-between gap-2 text-[11px] text-warning"
    >
      <div class="flex items-center gap-1.5 min-w-0">
        <AlertTriangle class="w-3.5 h-3.5 shrink-0" :stroke-width="1.75" />
        <span class="truncate">系统通知未启用，提醒仍保存在这里</span>
      </div>
      <button
        type="button"
        class="shrink-0 font-medium underline cursor-pointer"
        @click="appStore.openSettings('reminders')"
      >
        去设置
      </button>
    </div>

    <!-- U09: In-app missed/due summary batch action -->
    <div
      v-if="dueGroup.length > 1"
      class="shrink-0 mb-2 px-2.5 py-1 rounded-[var(--radius)] bg-accent/70 border border-border flex items-center justify-between gap-2 text-[12px]"
    >
      <span class="text-foreground tabular-nums">有 {{ dueGroup.length }} 条提醒已到期</span>
      <button
        type="button"
        class="text-primary font-medium hover:underline cursor-pointer"
        @click="dataStore.markAllDueRemindersDone(); appStore.showToast('已全部标为处理')"
      >
        全部标为已处理
      </button>
    </div>

    <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1 space-y-2.5">
      <EmptyErrorState
        v-if="sections.length === 0"
        message="暂无提醒事项，选择预设时间即可快速创建"
        action-label="新建提醒"
        @action="appStore.openReminderForm()"
      />

      <div v-for="section in sections" :key="section.key">
        <div class="px-2 pb-1 text-[11px] leading-[16px] font-medium" :class="section.isDue ? 'text-warning' : 'text-muted-foreground'">
          {{ section.title }} ({{ section.items.length }})
        </div>
        <div class="divide-y divide-border/50">
          <div
            v-for="r in section.items"
            :key="r.id"
            role="button"
            tabindex="0"
            class="group h-[var(--app-row-height)] px-2 flex items-center gap-2 rounded-[var(--radius)] hover:bg-muted/70 transition-colors cursor-pointer"
            @click="appStore.openReminderForm({ reminderId: r.id })"
            @keydown.enter="appStore.openReminderForm({ reminderId: r.id })"
          >
            <BellRing v-if="r.status === 'due'" class="w-3.5 h-3.5 text-warning shrink-0" :stroke-width="1.75" />
            <CheckCircle2 v-else-if="r.status === 'done'" class="w-3.5 h-3.5 text-success shrink-0" :stroke-width="1.75" />
            <Bell v-else class="w-3.5 h-3.5 text-muted-foreground shrink-0" :stroke-width="1.75" />

            <span
              class="flex-1 min-w-0 truncate text-[13px] leading-[19px]"
              :class="r.status === 'done' || r.status === 'cancelled' ? 'line-through text-muted-foreground' : 'text-foreground'"
            >
              {{ r.content }}
            </span>

            <span
              class="text-[11px] leading-[16px] shrink-0 tabular-nums"
              :class="r.status === 'due' ? 'text-warning font-medium' : 'text-muted-foreground'"
            >
              {{ r.status === 'due' ? '已到期 · ' : '' }}{{ formatReminderDisplay(r.fireAtUtc) }}
            </span>

            <div class="w-6 flex justify-end shrink-0" @click.stop>
              <QdDropdown :items="menuForReminder(r)" @select="handleAction(r, $event)">
                <button
                  type="button"
                  aria-label="提醒操作"
                  class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-6 h-6 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
                >
                  <MoreHorizontal class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
                </button>
              </QdDropdown>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
