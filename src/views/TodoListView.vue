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
import PageHeader from '@/components/common/PageHeader.vue'
import FilterMenu from '@/components/common/FilterMenu.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdCheckbox from '@/components/ui/QdCheckbox.vue'
import QdDropdown, { type DropdownActionItem } from '@/components/ui/QdDropdown.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { useImeGuard } from '@/utils/ime'
import { splitTextToTodos } from '@/utils/taskSplitter'
import type { Task } from '@/types/models'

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
  appStore.registerUndo('创建待办', () => dataStore.permanentlyDeleteTask(created.id), '已创建待办')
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
    appStore.showToast(`已完成待办，已取消 ${cancelledReminders.length} 条关联提醒`, {
      duration: 8000,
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
    { id: 'remind', label: '设置提醒' },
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
    appStore.registerUndo('删除待办', () => dataStore.restoreTask(task.id), '已移至回收站')
  }
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader title="待办">
      <template #actions>
        <FilterMenu v-model="filter" :options="filterOptions" />
        <QdButton variant="secondary" size="sm" @click="createNewGroup">
          <FolderPlus class="w-3.5 h-3.5" :stroke-width="1.75" />
          <span>分组</span>
        </QdButton>
      </template>
    </PageHeader>

    <!-- Full-width quick add input (Enter creates and stays focused) -->
    <div class="shrink-0 mb-2 flex items-center gap-1 bg-card border border-input focus-within:border-ring rounded-[var(--radius)] px-2 h-8">
      <input
        ref="quickInputRef"
        v-model="quickInput"
        type="text"
        placeholder="添加一条待办，按 Enter 创建（多行粘贴自动识别）…"
        aria-label="快速新增待办"
        class="flex-1 bg-transparent text-[13px] leading-[19px] text-foreground placeholder:text-muted-foreground outline-none"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
        @keydown="onQuickKeydown"
        @paste="onQuickPaste"
      />
      <QdButton
        variant="ghost"
        size="icon"
        class="h-6 w-6"
        title="添加待办"
        aria-label="添加待办"
        @click="handleQuickAdd"
      >
        <Plus class="w-3.5 h-3.5 text-primary" :stroke-width="2" />
      </QdButton>
    </div>

    <!-- Scrollable Todo List -->
    <div class="flex-1 min-h-0 overflow-y-auto -mx-1 px-1 space-y-2">
      <EmptyErrorState
        v-if="dataStore.activeTasks.length === 0 && dataStore.activeTaskGroups.length === 0"
        message="还没有待办事项，在上方输入后按 Enter 即可创建"
      />

      <!-- Task Groups -->
      <div v-for="group in dataStore.activeTaskGroups" :key="group.id" class="space-y-0.5">
        <div class="h-7 px-1.5 flex items-center justify-between gap-1.5 rounded-[var(--radius)] hover:bg-muted/60">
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
            管理
          </button>
        </div>

        <div v-if="!group.collapsed" class="pl-3 divide-y divide-border/50">
          <div
            v-for="task in getGroupTasks(group.id)"
            :key="task.id"
            class="group h-[var(--app-row-height)] px-1.5 flex items-center gap-2 rounded-[var(--radius)] hover:bg-muted/70 transition-colors"
          >
            <QdCheckbox
              :model-value="task.status === 'completed'"
              :aria-label="`标记 ${task.title}`"
              @update:model-value="handleToggleTask(task)"
            />
            <button
              type="button"
              class="flex-1 min-w-0 text-left truncate text-[13px] leading-[19px] cursor-pointer"
              :class="task.status === 'completed' ? 'line-through text-muted-foreground' : 'text-foreground'"
              @click="appStore.openTaskDetail(task.id, group.id)"
            >
              {{ task.title }}
            </button>
            <Pin v-if="task.pinned" class="w-3 h-3 text-primary shrink-0" :stroke-width="1.75" />
            <span v-if="task.dueDate" class="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground tabular-nums shrink-0">
              <Calendar class="w-3 h-3" :stroke-width="1.75" />
              {{ task.dueDate.slice(5) }}
            </span>
            <Bell v-if="hasActiveReminder(task.id)" class="w-3 h-3 text-warning shrink-0" :stroke-width="1.75" />
            <div class="w-6 flex justify-end shrink-0">
              <QdDropdown :items="taskMenuItems(task)" @select="handleTaskAction(task, $event)">
                <button
                  type="button"
                  aria-label="任务操作"
                  class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-6 h-6 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
                >
                  <MoreHorizontal class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
                </button>
              </QdDropdown>
            </div>
          </div>
          <p v-if="getGroupTasks(group.id).length === 0" class="py-1.5 px-2 text-[11px] text-muted-foreground">
            此分组暂无符合条件的待办
          </p>
        </div>
      </div>

      <!-- Ungrouped Tasks -->
      <div v-if="ungroupedTasks.length > 0" class="divide-y divide-border/50">
        <div
          v-for="task in ungroupedTasks"
          :key="task.id"
          class="group h-[var(--app-row-height)] px-1.5 flex items-center gap-2 rounded-[var(--radius)] hover:bg-muted/70 transition-colors"
        >
          <QdCheckbox
            :model-value="task.status === 'completed'"
            :aria-label="`标记 ${task.title}`"
            @update:model-value="handleToggleTask(task)"
          />
          <button
            type="button"
            class="flex-1 min-w-0 text-left truncate text-[13px] leading-[19px] cursor-pointer"
            :class="task.status === 'completed' ? 'line-through text-muted-foreground' : 'text-foreground'"
            @click="appStore.openTaskDetail(task.id, null)"
          >
            {{ task.title }}
          </button>
          <Pin v-if="task.pinned" class="w-3 h-3 text-primary shrink-0" :stroke-width="1.75" />
          <span v-if="task.dueDate" class="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground tabular-nums shrink-0">
            <Calendar class="w-3 h-3" :stroke-width="1.75" />
            {{ task.dueDate.slice(5) }}
          </span>
          <Bell v-if="hasActiveReminder(task.id)" class="w-3 h-3 text-warning shrink-0" :stroke-width="1.75" />
          <div class="w-6 flex justify-end shrink-0">
            <QdDropdown :items="taskMenuItems(task)" @select="handleTaskAction(task, $event)">
              <button
                type="button"
                aria-label="任务操作"
                class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 w-6 h-6 rounded flex items-center justify-center hover:bg-secondary cursor-pointer"
              >
                <MoreHorizontal class="w-3.5 h-3.5 text-muted-foreground" :stroke-width="1.75" />
              </button>
            </QdDropdown>
          </div>
        </div>
      </div>

      <!-- Collapsible Completed Section when in 'pending' filter -->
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
        <div v-if="showCompletedSection" class="divide-y divide-border/40">
          <div
            v-for="task in completedTasks"
            :key="task.id"
            class="group h-[var(--app-row-height)] px-1.5 flex items-center gap-2 rounded-[var(--radius)] hover:bg-muted/60"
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
  </div>
</template>
