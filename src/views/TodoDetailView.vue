<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUp, ArrowDown, Bell, Plus, Trash2 } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdCheckbox from '@/components/ui/QdCheckbox.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { useImeGuard } from '@/utils/ime'

const appStore = useAppStore()
const dataStore = useDataStore()
const { onCompositionStart, onCompositionEnd, shouldIgnoreKey } = useImeGuard()

const activeTask = computed(() =>
  appStore.activeTaskId
    ? dataStore.tasks.find((t) => t.id === appStore.activeTaskId && !t.deletedAt) || null
    : null
)

const activeGroup = computed(() =>
  appStore.activeTaskGroupId
    ? dataStore.taskGroups.find((g) => g.id === appStore.activeTaskGroupId && !g.deletedAt) || null
    : null
)

// Single Task edit fields
const taskTitle = ref('')
const taskDesc = ref('')
const taskDueDate = ref('')
const taskGroupId = ref<string>('')

watch(
  activeTask,
  (t) => {
    if (!t) return
    taskTitle.value = t.title
    taskDesc.value = t.description
    taskDueDate.value = t.dueDate || ''
    taskGroupId.value = t.groupId || ''
  },
  { immediate: true }
)

function saveTaskEdits() {
  if (!activeTask.value || !taskTitle.value.trim()) return
  dataStore.updateTask(activeTask.value.id, {
    title: taskTitle.value.trim(),
    description: taskDesc.value,
    dueDate: taskDueDate.value || null,
    groupId: taskGroupId.value || null,
  })
}

// Group edit fields
const groupTitle = ref('')
const quickGroupTask = ref('')
const deleteGroupConfirmOpen = ref(false)
const deleteTasksWithGroup = ref(false)

watch(
  activeGroup,
  (g) => {
    if (g) groupTitle.value = g.title
  },
  { immediate: true }
)

const groupTasks = computed(() =>
  activeGroup.value
    ? dataStore.activeTasks.filter((t) => t.groupId === activeGroup.value!.id)
    : []
)

const groupProgressText = computed(() => {
  const total = groupTasks.value.length
  const done = groupTasks.value.filter((t) => t.status === 'completed').length
  return `${done}/${total}`
})

function addTaskToGroup() {
  if (!activeGroup.value || !quickGroupTask.value.trim()) return
  dataStore.createTask({
    title: quickGroupTask.value.trim(),
    groupId: activeGroup.value.id,
  })
  quickGroupTask.value = ''
}

function onGroupAddKeydown(e: KeyboardEvent) {
  if (shouldIgnoreKey(e)) return
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    addTaskToGroup()
  }
}

function moveTaskOrder(idx: number, delta: -1 | 1) {
  if (!activeGroup.value) return
  const list = [...groupTasks.value]
  const target = idx + delta
  if (target < 0 || target >= list.length) return
  ;[list[idx], list[target]] = [list[target], list[idx]]
  dataStore.reorderGroupTasks(
    activeGroup.value.id,
    list.map((t) => t.id)
  )
}

function confirmDeleteGroup() {
  if (!activeGroup.value) return
  const { cancelledReminders } = dataStore.deleteTaskGroup(
    activeGroup.value.id,
    deleteTasksWithGroup.value
  )
  appStore.showToast(
    deleteTasksWithGroup.value
      ? `已删除分组及组内任务${cancelledReminders.length ? `（取消 ${cancelledReminders.length} 条提醒）` : ''}`
      : '已删除分组，任务已移至未分组'
  )
  appStore.navigateTab('todos')
}

function deleteCurrentTask() {
  if (!activeTask.value) return
  const id = activeTask.value.id
  dataStore.softDeleteTask(id, true)
  appStore.registerUndo('删除待办', () => dataStore.restoreTask(id), '已移至回收站')
  appStore.navigateTab('todos')
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <!-- Mode A: Single Task Detail -->
    <template v-if="activeTask">
      <PageHeader
        title="待办详情"
        show-back
        back-label="返回待办列表"
        @back="saveTaskEdits(); appStore.navigateTab('todos')"
      >
        <template #actions>
          <QdButton
            variant="ghost"
            size="icon"
            title="设置提醒"
            aria-label="设置提醒"
            @click="
              appStore.openReminderForm({
                content: taskTitle || activeTask.title,
                targetType: 'task',
                targetId: activeTask.id,
              })
            "
          >
            <Bell class="w-4 h-4 text-muted-foreground" :stroke-width="1.75" />
          </QdButton>
          <QdButton
            variant="ghost"
            size="icon"
            title="删除待办"
            aria-label="删除待办"
            @click="deleteCurrentTask"
          >
            <Trash2 class="w-4 h-4 text-destructive" :stroke-width="1.75" />
          </QdButton>
        </template>
      </PageHeader>

      <div class="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-0.5">
        <div class="flex items-center gap-2">
          <QdCheckbox
            :model-value="activeTask.status === 'completed'"
            aria-label="切换完成状态"
            @update:model-value="dataStore.toggleTaskStatus(activeTask.id)"
          />
          <QdInput
            v-model="taskTitle"
            placeholder="任务标题"
            aria-label="任务标题"
            @blur="saveTaskEdits"
          />
        </div>

        <div>
          <label class="block text-[11px] text-muted-foreground mb-1">补充说明（可选）</label>
          <textarea
            v-model="taskDesc"
            rows="3"
            placeholder="添加背景、备注或子步骤…"
            class="w-full p-2 text-[13px] leading-[19px] bg-card border border-input focus:border-ring rounded-[var(--radius)] text-foreground placeholder:text-muted-foreground outline-none resize-none"
            @blur="saveTaskEdits"
          />
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block text-[11px] text-muted-foreground mb-1">截止日期（不自动通知）</label>
            <input
              v-model="taskDueDate"
              type="date"
              class="w-full h-8 px-2 text-[12px] bg-card border border-input rounded-[var(--radius)] text-foreground tabular-nums"
              @change="saveTaskEdits"
            />
          </div>
          <div>
            <label class="block text-[11px] text-muted-foreground mb-1">所属分组</label>
            <select
              v-model="taskGroupId"
              class="w-full h-8 px-2 text-[12px] bg-card border border-input rounded-[var(--radius)] text-foreground"
              @change="saveTaskEdits"
            >
              <option value="">未分组</option>
              <option v-for="g in dataStore.activeTaskGroups" :key="g.id" :value="g.id">
                {{ g.title }}
              </option>
            </select>
          </div>
        </div>
      </div>
    </template>

    <!-- Mode B: Task Group Detail -->
    <template v-else-if="activeGroup">
      <PageHeader
        :title="activeGroup.title"
        :subtitle="groupProgressText"
        show-back
        back-label="返回待办列表"
        @back="appStore.navigateTab('todos')"
      >
        <template #actions>
          <QdButton
            variant="ghost"
            size="icon"
            title="删除分组"
            aria-label="删除分组"
            @click="deleteGroupConfirmOpen = true"
          >
            <Trash2 class="w-4 h-4 text-destructive" :stroke-width="1.75" />
          </QdButton>
        </template>
      </PageHeader>

      <div class="shrink-0 mb-2 space-y-1.5">
        <QdInput
          v-model="groupTitle"
          placeholder="分组名称"
          aria-label="分组名称"
          @blur="dataStore.updateTaskGroup(activeGroup.id, { title: groupTitle })"
        />
        <div class="flex items-center gap-1 bg-card border border-input focus-within:border-ring rounded-[var(--radius)] px-2 h-8">
          <input
            v-model="quickGroupTask"
            type="text"
            placeholder="在此分组内新增待办，Enter 确认…"
            class="flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground outline-none"
            @compositionstart="onCompositionStart"
            @compositionend="onCompositionEnd"
            @keydown="onGroupAddKeydown"
          />
          <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="新增" @click="addTaskToGroup">
            <Plus class="w-3.5 h-3.5 text-primary" />
          </QdButton>
        </div>
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto divide-y divide-border/50">
        <EmptyErrorState
          v-if="groupTasks.length === 0"
          message="此分组还没有任务，在上方输入即可添加"
        />
        <div
          v-for="(task, idx) in groupTasks"
          :key="task.id"
          class="group h-[var(--app-row-height)] px-1.5 flex items-center gap-2 rounded-[var(--radius)] hover:bg-muted/70"
        >
          <QdCheckbox
            :model-value="task.status === 'completed'"
            :aria-label="`标记 ${task.title}`"
            @update:model-value="dataStore.toggleTaskStatus(task.id)"
          />
          <button
            type="button"
            class="flex-1 min-w-0 text-left truncate text-[13px] cursor-pointer"
            :class="task.status === 'completed' ? 'line-through text-muted-foreground' : 'text-foreground'"
            @click="appStore.openTaskDetail(task.id, activeGroup.id)"
          >
            {{ task.title }}
          </button>
          <div class="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 shrink-0">
            <QdButton variant="ghost" size="icon" class="h-6 w-6" title="上移" :disabled="idx === 0" @click="moveTaskOrder(idx, -1)">
              <ArrowUp class="w-3 h-3" />
            </QdButton>
            <QdButton variant="ghost" size="icon" class="h-6 w-6" title="下移" :disabled="idx === groupTasks.length - 1" @click="moveTaskOrder(idx, 1)">
              <ArrowDown class="w-3 h-3" />
            </QdButton>
          </div>
        </div>
      </div>

      <ConfirmDialog
        v-model:open="deleteGroupConfirmOpen"
        :title="`删除分组「${activeGroup.title}」`"
        description="请选择如何处理组内的待办事项："
        confirm-label="删除分组"
        destructive
        @confirm="confirmDeleteGroup"
      >
        <label class="flex items-center gap-2 text-[12px] text-foreground cursor-pointer">
          <input v-model="deleteTasksWithGroup" type="checkbox" class="accent-[var(--primary)]" />
          <span>同时删除组内 {{ groupTasks.length }} 条待办及关联提醒（不勾选则保留至未分组）</span>
        </label>
      </ConfirmDialog>
    </template>

    <EmptyErrorState
      v-else
      variant="error"
      message="未找到对应的待办或分组"
      action-label="返回待办列表"
      @action="appStore.navigateTab('todos')"
    />
  </div>
</template>
