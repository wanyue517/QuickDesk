<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import {
  ChevronRight,
  ChevronDown,
  FolderPlus,
  Plus,
  MoreHorizontal,
  Bell,
  Calendar,
  Pin,
} from 'lucide-vue-next'
import MasterDetailShell from '@/components/common/MasterDetailShell.vue'
import PageHeader from '@/components/common/PageHeader.vue'
import FilterMenu from '@/components/common/FilterMenu.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import TodoDetailView from '@/views/TodoDetailView.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdCheckbox from '@/components/ui/QdCheckbox.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import QdContextMenu from '@/components/ui/QdContextMenu.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { useImeGuard } from '@/utils/ime'
import { splitTextToTodos } from '@/utils/taskSplitter'
import type { Task } from '@/types/models'
import { cn } from '@/utils/cn'

const appStore = useAppStore()
const dataStore = useDataStore()
const { onCompositionStart, onCompositionEnd, shouldIgnoreKey } = useImeGuard()

const filter = ref<'pending' | 'all' | 'completed'>('pending')
const quickInput = ref('')
const quickInputRef = ref<HTMLInputElement | null>(null)
const showCompletedSection = ref(false)

const filterOptions = [
  { id: 'pending', label: '未完成' },
  { id: 'all', label: '全部' },
  { id: 'completed', label: '已完成' },
]

const hasDetail = computed(
  () => Boolean(appStore.activeTaskId || appStore.activeTaskGroupId)
)

onMounted(() => {
  void nextTick(() => quickInputRef.value?.focus())
})

function handleQuickAdd() {
  const text = quickInput.value.trim()
  if (!text) {
    quickInputRef.value?.focus()
    return
  }
  const created = dataStore.createTask({ title: text })
  quickInput.value = ''
  appStore.registerUndo('已添加待办', () => dataStore.permanentlyDeleteTask(created.id), '已添加待办')
  void nextTick(() => quickInputRef.value?.focus())
}

function onQuickKeydown(e: KeyboardEvent) {
  if (shouldIgnoreKey(e)) return
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    handleQuickAdd()
  }
}

function onQuickPaste(e: ClipboardEvent) {
  const pasted = e.clipboardData?.getData('text/plain') || ''
  if (pasted.includes('\n') && pasted.trim().split('\n').filter(Boolean).length >= 2) {
    e.preventDefault()
    const split = splitTextToTodos(pasted)
    if (split.candidates.length > 1) {
      appStore.openBatchTodoPreview(pasted, split)
    } else {
      quickInput.value += pasted.trim()
    }
  }
}

function createNewGroup() {
  const group = dataStore.createTaskGroup()
  appStore.openTaskGroupDetail(group.id)
}

function getGroupTasks(groupId: string | null) {
  return dataStore.activeTasks.filter((t) => {
    if (t.groupId !== groupId) return false
    if (filter.value === 'pending') return t.status === 'pending'
    if (filter.value === 'completed') return t.status === 'completed'
    return true
  })
}

function groupProgress(groupId: string) {
  const all = dataStore.activeTasks.filter((t) => t.groupId === groupId)
  const done = all.filter((t) => t.status === 'completed').length
  return `${done}/${all.length}`
}

const ungroupedTasks = computed(() => getGroupTasks(null))
const completedTasks = computed(() =>
  dataStore.activeTasks.filter((t) => t.status === 'completed')
)

function hasActiveReminder(taskId: string) {
  return dataStore.activeReminders.some(
    (r) => r.targetType === 'task' && r.targetId === taskId && (r.status === 'scheduled' || r.status === 'due')
  )
}

function handleToggleTask(task: Task) {
  const { cancelledReminders } = dataStore.toggleTaskStatus(task.id)
  if (cancelledReminders.length > 0) {
    appStore.showToast('已完成待办', {
      duration: 5000,
      action: {
        label: '撤销',
        onClick: () => {
          dataStore.toggleTaskStatus(task.id)
          cancelledReminders.forEach((r) => dataStore.restoreReminderToScheduled(r))
        },
      },
    })
  }
}

function taskMenuItems(task: Task): DropdownActionItem[] {
  const groupMoves = dataStore.activeTaskGroups.map((g) => ({
    id: `move_${g.id}`,
    label: `移至「${g.title}」`,
    disabled: task.groupId === g.id,
  }))
  return [
    { id: 'edit', label: '编辑详情' },
    { id: 'remind', label: '添加提醒' },
    { id: 'pin', label: task.pinned ? '取消置顶' : '置顶' },
    ...(groupMoves.length > 0 ? [{ id: 'move_none', label: '移至未分组', disabled: !task.groupId, dividerBefore: true }, ...groupMoves] : []),
    { id: 'delete', label: '删除', destructive: true, dividerBefore: true },
  ]
}

function handleTaskAction(task: Task, actionId: string) {
  if (actionId === 'edit') {
    appStore.openTaskDetail(task.id, task.groupId)
  } else if (actionId === 'remind') {
    appStore.openReminderForm({
      content: task.title,
      targetType: 'task',
      targetId: task.id,
    })
  } else if (actionId === 'pin') {
    dataStore.updateTask(task.id, { pinned: !task.pinned })
  } else if (actionId === 'move_none') {
    dataStore.updateTask(task.id, { groupId: null })
  } else if (actionId.startsWith('move_')) {
    dataStore.updateTask(task.id, { groupId: actionId.replace('move_', '') })
  } else if (actionId === 'delete') {
    dataStore.softDeleteTask(task.id, true)
    if (appStore.activeTaskId === task.id) appStore.activeTaskId = null
    appStore.registerUndo('已删除待办', () => dataStore.restoreTask(task.id), '已移至回收站')
  }
}
</script>

<template>
  <MasterDetailShell
    :has-detail="hasDetail"
    sidebar-width-class="w-[264px]"
    empty-text="选择左侧待办或分组查看详情"
    empty-action-label="新建分组"
    @empty-action="createNewGroup"
  >
    <template #list="{ isSidebar }">
      <PageHeader title="待办">
        <template #actions>
          <FilterMenu v-if="!isSidebar" v-model="filter" :options="filterOptions" />
          <QdButton variant="secondary" size="sm" @click="createNewGroup">
            <FolderPlus class="w-3.5 h-3.5" :stroke-width="1.75" />
            <span v-if="!isSidebar">新建分组</span>
          </QdButton>
        </template>
      </PageHeader>

      <div class="shrink-0 mb-2.5 flex items-center gap-1.5 bg-card border border-input/90 focus-within:border-ring rounded-[var(--radius)] px-3 h-9 shadow-2xs">
        <input
          ref="quickInputRef"
          v-model="quickInput"
          type="text"
          placeholder="添加待办…"
          aria-label="添加待办"
          class="flex-1 min-w-0 bg-transparent text-[14px] leading-[22px] text-foreground placeholder:text-muted-foreground outline-none"
          @compositionstart="onCompositionStart"
          @compositionend="onCompositionEnd"
          @keydown="onQuickKeydown"
          @paste="onQuickPaste"
        />
        <QdButton
          variant="ghost"
          size="icon"
          class="h-7 w-7"
          title="添加"
          aria-label="添加"
          @click="handleQuickAdd"
        >
          <Plus class="w-4 h-4 text-primary" :stroke-width="2" />
        </QdButton>
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1 space-y-2">
        <EmptyErrorState
          v-if="dataStore.activeTasks.length === 0 && dataStore.activeTaskGroups.length === 0"
          message="暂无待办事项"
        />

        <!-- Task Groups -->
        <div v-for="group in dataStore.activeTaskGroups" :key="group.id" class="space-y-0.5">
          <div
            :class="
              cn(
                'h-7 px-1.5 flex items-center justify-between gap-1.5 rounded-[var(--radius)]',
                appStore.activeTaskGroupId === group.id && !appStore.activeTaskId
                  ? 'bg-accent/70'
                  : 'hover:bg-muted/60'
              )
            "
          >
            <button
              type="button"
              class="flex items-center gap-1 min-w-0 flex-1 text-left cursor-pointer"
              @click="dataStore.updateTaskGroup(group.id, { collapsed: !group.collapsed })"
            >
              <ChevronRight v-if="group.collapsed" class="w-3.5 h-3.5 text-muted-foreground shrink-0" :stroke-width="1.75" />
              <ChevronDown v-else class="w-3.5 h-3.5 text-muted-foreground shrink-0" :stroke-width="1.75" />
              <span class="text-[12px] leading-[17px] font-semibold text-foreground truncate">
                {{ group.title }}
              </span>
              <span class="text-[11px] leading-[16px] text-muted-foreground tabular-nums shrink-0">
                {{ groupProgress(group.id) }}
              </span>
            </button>
            <button
              type="button"
              class="text-[11px] text-primary hover:underline cursor-pointer shrink-0"
              @click="appStore.openTaskGroupDetail(group.id)"
            >
              详情
            </button>
          </div>

          <div v-if="!group.collapsed" class="pl-2.5 space-y-0.5">
            <div
              v-for="task in getGroupTasks(group.id)"
              :key="task.id"
              :class="
                cn(
                  'group h-[var(--app-row-height)] px-1.5 flex items-center gap-2 rounded-[var(--radius)] transition-colors',
                  appStore.activeTaskId === task.id
                    ? 'bg-accent text-accent-foreground'
                    : 'hover:bg-muted/70'
                )
              "
            >
              <QdCheckbox
                :model-value="task.status === 'completed'"
                :aria-label="`完成 ${task.title}`"
                @update:model-value="handleToggleTask(task)"
              />
              <button
                type="button"
                class="flex-1 min-w-0 text-left truncate text-[13px] leading-[19px] cursor-pointer"
                :class="task.status === 'completed' ? 'line-through text-muted-foreground' : ''"
                @click="appStore.openTaskDetail(task.id, group.id)"
              >
                {{ task.title }}
              </button>
              <Pin v-if="task.pinned && !isSidebar" class="w-3 h-3 text-primary shrink-0" :stroke-width="1.75" />
              <span v-if="task.dueDate && !isSidebar" class="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground tabular-nums shrink-0">
                <Calendar class="w-3 h-3" :stroke-width="1.75" />
                {{ task.dueDate.slice(5) }}
              </span>
              <Bell v-if="hasActiveReminder(task.id) && !isSidebar" class="w-3 h-3 text-warning shrink-0" :stroke-width="1.75" />
              <div v-if="!isSidebar" class="w-6 flex justify-end shrink-0">
                <QdDropdown :items="taskMenuItems(task)" @select="handleTaskAction(task, $event)">
                  <button
                    type="button"
                    aria-label="更多"
                    class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-6 h-6 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
                  >
                    <MoreHorizontal class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
                  </button>
                </QdDropdown>
              </div>
            </div>
          </div>
        </div>

        <!-- Ungrouped Tasks -->
        <div v-if="ungroupedTasks.length > 0" class="space-y-1">
          <QdContextMenu
            v-for="task in ungroupedTasks"
            :key="task.id"
            :items="taskMenuItems(task)"
            @select="handleTaskAction(task, $event)"
          >
            <div
              :class="
                cn(
                  'group min-h-[var(--app-row-height)] px-3 py-2 flex items-center gap-2.5 rounded-[var(--radius)] transition-colors',
                  appStore.activeTaskId === task.id
                    ? 'bg-accent text-accent-foreground'
                    : 'hover:bg-muted/70'
                )
              "
            >
              <QdCheckbox
                :model-value="task.status === 'completed'"
                :aria-label="`完成 ${task.title}`"
                @update:model-value="handleToggleTask(task)"
              />
              <button
                type="button"
                class="flex-1 min-w-0 text-left truncate text-[14px] leading-[22px] cursor-pointer"
                :class="task.status === 'completed' ? 'line-through text-muted-foreground' : ''"
                @click="appStore.openTaskDetail(task.id, null)"
              >
                {{ task.title }}
              </button>
              <Pin v-if="task.pinned && !isSidebar" class="w-3.5 h-3.5 text-primary shrink-0" :stroke-width="1.75" />
              <span v-if="task.dueDate && !isSidebar" class="inline-flex items-center gap-1 text-[12px] text-muted-foreground tabular-nums shrink-0">
                <Calendar class="w-3.5 h-3.5" :stroke-width="1.75" />
                {{ task.dueDate.slice(5) }}
              </span>
              <Bell v-if="hasActiveReminder(task.id) && !isSidebar" class="w-3.5 h-3.5 text-warning shrink-0" :stroke-width="1.75" />
              <div v-if="!isSidebar" class="w-7 flex justify-end shrink-0">
                <QdDropdown :items="taskMenuItems(task)" @select="handleTaskAction(task, $event)">
                  <button
                    type="button"
                    aria-label="更多"
                    class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-7 h-7 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
                  >
                    <MoreHorizontal class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
                  </button>
                </QdDropdown>
              </div>
            </div>
          </QdContextMenu>
        </div>

        <!-- Collapsible Completed Section -->
        <div v-if="filter === 'pending' && completedTasks.length > 0" class="pt-1 border-t border-border/60">
          <button
            type="button"
            class="flex items-center gap-1 px-1.5 py-1 text-[12px] text-muted-foreground hover:text-foreground cursor-pointer"
            @click="showCompletedSection = !showCompletedSection"
          >
            <ChevronDown v-if="showCompletedSection" class="w-3.5 h-3.5" :stroke-width="1.75" />
            <ChevronRight v-else class="w-3.5 h-3.5" :stroke-width="1.75" />
            <span>已完成 ({{ completedTasks.length }})</span>
          </button>
          <div v-if="showCompletedSection" class="space-y-0.5">
            <div
              v-for="task in completedTasks"
              :key="task.id"
              :class="
                cn(
                  'group h-[var(--app-row-height)] px-1.5 flex items-center gap-2 rounded-[var(--radius)]',
                  appStore.activeTaskId === task.id ? 'bg-accent' : 'hover:bg-muted/60'
                )
              "
            >
              <QdCheckbox
                :model-value="true"
                :aria-label="`恢复 ${task.title}`"
                @update:model-value="handleToggleTask(task)"
              />
              <button
                type="button"
                class="flex-1 min-w-0 text-left truncate text-[13px] line-through text-muted-foreground cursor-pointer"
                @click="appStore.openTaskDetail(task.id, task.groupId)"
              >
                {{ task.title }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #detail="{ collapsed, canCollapse, toggleSidebar }">
      <TodoDetailView
        :embedded="canCollapse"
        :sidebar-collapsed="collapsed"
        @toggle-sidebar="toggleSidebar"
      />
    </template>
  </MasterDetailShell>
</template>
