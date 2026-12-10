<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUp, ArrowDown, Bell, Plus, Sparkles, Trash2, PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdCheckbox from '@/components/ui/QdCheckbox.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import QdDatePicker from '@/components/ui/QdDatePicker.vue'
import QdSelect from '@/components/ui/QdSelect.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { useImeGuard } from '@/utils/ime'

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

const activeTask = computed(() =>
  appStore.activeTaskId
    ? dataStore.tasks.find((t) => t.id === appStore.activeTaskId && !t.deletedAt) || null
    : null
)

const activeGroup = computed(() =>
  appStore.activeTaskGroupId && !appStore.activeTaskId
    ? dataStore.taskGroups.find((g) => g.id === appStore.activeTaskGroupId && !g.deletedAt) || null
    : null
)

const taskTitle = ref('')
const taskDesc = ref('')
const taskDueDate = ref<string | null>(null)
const taskGroupId = ref<string>('__none__')

const groupSelectOptions = computed(() => [
  { value: '__none__', label: '未分组' },
  ...dataStore.activeTaskGroups.map((g) => ({ value: g.id, label: g.title })),
])

watch(
  activeTask,
  (t) => {
    if (!t) return
    taskTitle.value = t.title
    taskDesc.value = t.description
    taskDueDate.value = t.dueDate
    taskGroupId.value = t.groupId || '__none__'
  },
  { immediate: true }
)

function saveTaskEdits() {
  if (!activeTask.value || !taskTitle.value.trim()) return
  dataStore.updateTask(activeTask.value.id, {
    title: taskTitle.value.trim(),
    description: taskDesc.value,
    dueDate: taskDueDate.value,
    groupId: taskGroupId.value === '__none__' ? null : taskGroupId.value,
  })
}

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
  dataStore.deleteTaskGroup(activeGroup.value.id, deleteTasksWithGroup.value)
  appStore.showToast('已删除分组')
  appStore.activeTaskGroupId = null
}

function deleteCurrentTask() {
  if (!activeTask.value) return
  const id = activeTask.value.id
  dataStore.softDeleteTask(id, true)
  appStore.registerUndo('已删除待办', () => dataStore.restoreTask(id), '已移至回收站')
  appStore.activeTaskId = null
}

function closeDetail() {
  saveTaskEdits()
  appStore.activeTaskId = null
  appStore.activeTaskGroupId = null
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <!-- Mode A: Single Task Detail -->
    <template v-if="activeTask">
      <PageHeader
        title="待办详情"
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
            variant="ghost"
            size="icon"
            title="针对此待办使用 AI"
            aria-label="AI 助手"
            @click="
              appStore.openAiPanel({
                mode: 'context',
                sourceType: 'task',
                sourceId: activeTask.id,
                label: taskTitle || activeTask.title,
                text: [taskTitle || activeTask.title, taskDesc].filter(Boolean).join('\n'),
              })
            "
          >
            <Sparkles class="w-4 h-4 text-primary" :stroke-width="1.75" />
          </QdButton>
          <QdButton
            variant="ghost"
            size="icon"
            title="添加提醒"
            aria-label="添加提醒"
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
            title="删除"
            aria-label="删除"
            @click="deleteCurrentTask"
          >
            <Trash2 class="w-4 h-4 text-destructive" :stroke-width="1.75" />
          </QdButton>
        </template>
      </PageHeader>

      <div class="flex-1 min-h-0 overflow-y-auto space-y-3 pr-0.5">
        <div class="flex items-center gap-2">
          <QdCheckbox
            :model-value="activeTask.status === 'completed'"
            aria-label="完成"
            @update:model-value="dataStore.toggleTaskStatus(activeTask.id)"
          />
          <QdInput
            v-model="taskTitle"
            placeholder="待办内容"
            aria-label="待办内容"
            @blur="saveTaskEdits"
          />
        </div>

        <div>
          <label class="block text-[11px] text-muted-foreground mb-1">备注</label>
          <textarea
            v-model="taskDesc"
            rows="4"
            placeholder="添加备注…"
            class="w-full p-2.5 text-[13px] leading-[20px] bg-card border border-input/90 focus:border-ring rounded-[var(--radius)] text-foreground placeholder:text-muted-foreground outline-none resize-none shadow-2xs"
            @blur="saveTaskEdits"
          />
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[11px] text-muted-foreground mb-1">截止日期</label>
            <QdDatePicker
              v-model="taskDueDate"
              placeholder="设置日期"
              clearable
              class="w-full"
              @update:model-value="saveTaskEdits"
            />
          </div>
          <div>
            <label class="block text-[11px] text-muted-foreground mb-1">所属分组</label>
            <QdSelect
              v-model="taskGroupId"
              :options="groupSelectOptions"
              aria-label="所属分组"
              class="w-full"
              @update:model-value="saveTaskEdits"
            />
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

      <div class="shrink-0 mb-2 space-y-2">
        <QdInput
          v-model="groupTitle"
          placeholder="分组名称"
          aria-label="分组名称"
          @blur="dataStore.updateTaskGroup(activeGroup.id, { title: groupTitle })"
        />
        <div class="flex items-center gap-1 bg-card border border-input/90 focus-within:border-ring rounded-[var(--radius)] px-2.5 h-8 shadow-2xs">
          <input
            v-model="quickGroupTask"
            type="text"
            placeholder="添加分组待办…"
            class="flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground outline-none"
            @compositionstart="onCompositionStart"
            @compositionend="onCompositionEnd"
            @keydown="onGroupAddKeydown"
          />
          <QdButton variant="ghost" size="icon" class="h-6 w-6" aria-label="添加" @click="addTaskToGroup">
            <Plus class="w-3.5 h-3.5 text-primary" />
          </QdButton>
        </div>
      </div>

      <div class="flex-1 min-h-0 overflow-y-auto divide-y divide-border/50">
        <EmptyErrorState
          v-if="groupTasks.length === 0"
          message="暂无待办"
        />
        <div
          v-for="(task, idx) in groupTasks"
          :key="task.id"
          class="group h-[var(--app-row-height)] px-1.5 flex items-center gap-2 rounded-[var(--radius)] hover:bg-muted/70"
        >
          <QdCheckbox
            :model-value="task.status === 'completed'"
            :aria-label="`完成 ${task.title}`"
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
        description="选择如何处理组内待办事项："
        confirm-label="删除"
        destructive
        @confirm="confirmDeleteGroup"
      >
        <label class="flex items-center gap-2 text-[12px] text-foreground cursor-pointer">
          <input v-model="deleteTasksWithGroup" type="checkbox" class="accent-[var(--primary)]" />
          <span>同时删除组内 {{ groupTasks.length }} 条待办</span>
        </label>
      </ConfirmDialog>
    </template>

    <EmptyErrorState
      v-else
      variant="error"
      message="未找到该内容"
      action-label="返回列表"
      @action="closeDetail"
    />
  </div>
</template>
