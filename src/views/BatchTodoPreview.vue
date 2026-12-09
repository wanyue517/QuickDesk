<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, ChevronRight, Plus, Trash2, Merge, ArrowUp, ArrowDown } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdInput from '@/components/ui/QdInput.vue'
import QdCheckbox from '@/components/ui/QdCheckbox.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import type { TaskCandidate } from '@/types/models'
import { createUuid } from '@/utils/cn'
import { todayLocalDate } from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()

const candidates = ref<TaskCandidate[]>([])
const createAsGroup = ref(true)
const groupTitle = ref(`待办清单 ${todayLocalDate()}`)
const showOriginal = ref(false)
const errorMessage = ref<string | null>(null)
const largeBatchConfirmOpen = ref(false)

watch(
  () => appStore.batchTodoDraft,
  (draft) => {
    if (!draft) return
    candidates.value = draft.splitResult.candidates.map((c) => ({ ...c }))
    createAsGroup.value = draft.splitResult.suggestedMode === 'group' && candidates.value.length > 1
    groupTitle.value = `待办清单 ${todayLocalDate()}`
    errorMessage.value = null
  },
  { immediate: true }
)

const checkedCount = computed(
  () => candidates.value.filter((c) => c.checked && c.title.trim().length > 0).length
)

function addCandidate() {
  candidates.value.push({
    id: createUuid(),
    title: '',
    description: '',
    checked: true,
  })
}

function removeCandidate(idx: number) {
  candidates.value.splice(idx, 1)
}

function mergeWithPrevious(idx: number) {
  if (idx <= 0) return
  const prev = candidates.value[idx - 1]
  const curr = candidates.value[idx]
  const combinedDesc = [prev.description, curr.title, curr.description].filter(Boolean).join('\n')
  prev.description = combinedDesc
  candidates.value.splice(idx, 1)
}

function moveCandidate(idx: number, delta: -1 | 1) {
  const target = idx + delta
  if (target < 0 || target >= candidates.value.length) return
  ;[candidates.value[idx], candidates.value[target]] = [
    candidates.value[target],
    candidates.value[idx],
  ]
}

function createAsSingleTask() {
  const raw = appStore.batchTodoDraft?.rawText.trim() || ''
  if (!raw) return
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean)
  const created = dataStore.createTask({
    title: lines[0] || raw.slice(0, 80),
    description: lines.slice(1).join('\n'),
  })
  appStore.registerUndo('创建单条待办', () => dataStore.permanentlyDeleteTask(created.id), '已作为 1 条待办创建')
  appStore.closeBatchTodoPreview()
}

function executeBatchCreate() {
  errorMessage.value = null
  try {
    const result = dataStore.createTasksBatch({
      candidates: candidates.value,
      createAsGroup: createAsGroup.value,
      groupTitle: groupTitle.value,
    })
    appStore.registerUndo(
      `创建 ${result.createdTasks.length} 条待办`,
      () => dataStore.undoTaskBatch(result.batchId, result.group?.id ?? null),
      `已创建 ${result.createdTasks.length} 条待办`
    )
    appStore.closeBatchTodoPreview()
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '批量创建失败，已保留预览'
  }
}

function handleSubmitClick() {
  if (checkedCount.value === 0) return
  if (checkedCount.value > 50) {
    largeBatchConfirmOpen.value = true
    return
  }
  executeBatchCreate()
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      :title="`识别待办 · ${checkedCount} 条`"
      show-back
      back-label="取消并返回"
      @back="appStore.closeBatchTodoPreview()"
    >
      <template #actions>
        <QdButton variant="secondary" size="sm" @click="addCandidate">
          <Plus class="w-3.5 h-3.5" />
          <span>新增行</span>
        </QdButton>
      </template>
    </PageHeader>

    <!-- Collapsible original text -->
    <div v-if="appStore.batchTodoDraft" class="shrink-0 mb-2">
      <button
        type="button"
        class="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
        @click="showOriginal = !showOriginal"
      >
        <ChevronDown v-if="showOriginal" class="w-3.5 h-3.5" />
        <ChevronRight v-else class="w-3.5 h-3.5" />
        <span>查看原文（{{ appStore.batchTodoDraft.splitResult.reason }}）</span>
      </button>
      <pre
        v-if="showOriginal"
        class="mt-1 max-h-20 overflow-y-auto p-2 text-[11px] leading-[16px] font-mono bg-app-code border border-border rounded-[var(--radius)] whitespace-pre-wrap"
      >{{ appStore.batchTodoDraft.rawText }}</pre>
    </div>

    <!-- Group toggle & optional group title -->
    <div class="shrink-0 mb-2 flex items-center gap-2 flex-wrap">
      <label class="inline-flex items-center gap-1.5 text-[12px] text-foreground cursor-pointer">
        <input v-model="createAsGroup" type="checkbox" class="accent-[var(--primary)]" />
        <span>创建为一个分组</span>
      </label>
      <div v-if="createAsGroup" class="flex-1 min-w-[160px]">
        <QdInput v-model="groupTitle" placeholder="分组名称（可选）" aria-label="分组名称" class="h-7 text-[12px]" />
      </div>
    </div>

    <p v-if="errorMessage" class="mb-1.5 text-[11px] text-destructive">{{ errorMessage }}</p>

    <!-- Editable candidate rows -->
    <div class="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
      <div
        v-for="(item, idx) in candidates"
        :key="item.id"
        class="p-2 bg-card border border-border rounded-[var(--radius)] space-y-1"
      >
        <div class="flex items-center gap-1.5">
          <QdCheckbox v-model="item.checked" :aria-label="`选择第 ${idx + 1} 条`" />
          <input
            v-model="item.title"
            type="text"
            placeholder="待办内容…"
            class="flex-1 min-w-0 bg-transparent text-[13px] text-foreground outline-none border-b border-transparent focus:border-ring"
          />
          <div class="flex items-center gap-0.5 shrink-0">
            <QdButton
              v-if="idx > 0"
              variant="ghost"
              size="icon"
              class="h-6 w-6"
              title="合并到上一条"
              aria-label="合并到上一条"
              @click="mergeWithPrevious(idx)"
            >
              <Merge class="w-3 h-3 text-muted-foreground" />
            </QdButton>
            <QdButton variant="ghost" size="icon" class="h-6 w-6" title="上移" :disabled="idx === 0" @click="moveCandidate(idx, -1)">
              <ArrowUp class="w-3 h-3 text-muted-foreground" />
            </QdButton>
            <QdButton variant="ghost" size="icon" class="h-6 w-6" title="下移" :disabled="idx === candidates.length - 1" @click="moveCandidate(idx, 1)">
              <ArrowDown class="w-3 h-3 text-muted-foreground" />
            </QdButton>
            <QdButton variant="ghost" size="icon" class="h-6 w-6" title="移除" aria-label="移除" @click="removeCandidate(idx)">
              <Trash2 class="w-3 h-3 text-destructive" />
            </QdButton>
          </div>
        </div>
        <input
          v-model="item.description"
          type="text"
          placeholder="可选说明…"
          class="w-full pl-6 bg-transparent text-[11px] text-muted-foreground placeholder:text-muted-foreground/60 outline-none"
        />
      </div>
    </div>

    <!-- Bottom Action Bar -->
    <div class="shrink-0 pt-2 mt-2 border-t border-border flex items-center justify-between gap-2">
      <QdButton variant="secondary" size="sm" @click="createAsSingleTask">
        作为一条
      </QdButton>
      <div class="flex items-center gap-1.5">
        <QdButton variant="ghost" size="sm" @click="appStore.closeBatchTodoPreview()">
          取消
        </QdButton>
        <QdButton variant="primary" size="sm" :disabled="checkedCount === 0" @click="handleSubmitClick">
          创建 {{ checkedCount }} 条待办
        </QdButton>
      </div>
    </div>

    <ConfirmDialog
      v-model:open="largeBatchConfirmOpen"
      title="批量创建数量较多"
      :description="`即将一次性创建 ${checkedCount} 条待办（单批上限 200 条），确认继续吗？`"
      confirm-label="确认创建"
      @confirm="executeBatchCreate"
    />
  </div>
</template>
