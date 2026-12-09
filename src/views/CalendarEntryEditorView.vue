<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CheckCircle2, Trash2, ArrowRight } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import MarkdownEditor from '@/components/common/MarkdownEditor.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { formatChineseDateHeading } from '@/utils/dateUtils'

const appStore = useAppStore()
const dataStore = useDataStore()

const entry = computed(() =>
  dataStore.calendarEntries.find((c) => c.id === appStore.activeCalendarEntryId && !c.deletedAt) ||
  null
)

const title = ref('')
const markdown = ref('')
const saveStatus = ref<'idle' | 'saving' | 'saved' | 'error'>('saved')
let timer: ReturnType<typeof setTimeout> | null = null

watch(
  () => appStore.activeCalendarEntryId,
  () => {
    if (!entry.value) return
    title.value = entry.value.title
    markdown.value = entry.value.markdown
    saveStatus.value = 'saved'
  },
  { immediate: true }
)

function persistDraft(explicit = false) {
  if (!entry.value) return
  saveStatus.value = 'saving'
  // U11: autosaving draft does NOT automatically mark as filled
  dataStore.updateCalendarEntry(entry.value.id, {
    title: title.value,
    markdown: markdown.value,
  })
  saveStatus.value = 'saved'
  if (explicit) {
    appStore.showToast('已保存记事草稿', { duration: 1800 })
  }
}

watch([title, markdown], () => {
  if (!entry.value) return
  if (entry.value.title === title.value && entry.value.markdown === markdown.value) return
  saveStatus.value = 'saving'
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => persistDraft(false), 350)
})

const batchSiblings = computed(() => {
  if (!entry.value?.batchId) return []
  return dataStore.activeCalendarEntries
    .filter((c) => c.batchId === entry.value!.batchId)
    .sort((a, b) => a.localDate.localeCompare(b.localDate))
})

const batchProgress = computed(() => {
  if (batchSiblings.value.length === 0) return ''
  const filled = batchSiblings.value.filter((c) => c.filledStatus === 'filled').length
  return `批次 ${filled}/${batchSiblings.value.length}`
})

const nextUnfilledEntry = computed(() =>
  batchSiblings.value.find((c) => c.id !== entry.value?.id && c.filledStatus === 'empty') || null
)

function toggleFilled() {
  if (!entry.value) return
  const nextStatus = entry.value.filledStatus === 'filled' ? 'empty' : 'filled'
  dataStore.updateCalendarEntry(entry.value.id, {
    title: title.value,
    markdown: markdown.value,
    filledStatus: nextStatus,
  })
  appStore.showToast(nextStatus === 'filled' ? '已标为已填写' : '已标为待填写', { duration: 1800 })
}

function deleteEntry() {
  if (!entry.value) return
  dataStore.softDeleteCalendarEntry(entry.value.id)
  appStore.showToast('已移至回收站')
  appStore.navigateTab('calendar')
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      :title="entry ? formatChineseDateHeading(entry.localDate) : '每日记事'"
      :subtitle="batchProgress"
      show-back
      back-label="返回日历"
      @back="persistDraft(false); appStore.navigateTab('calendar')"
    >
      <template #actions>
        <QdButton
          v-if="nextUnfilledEntry"
          variant="ghost"
          size="sm"
          title="跳转同批次下一条未填写记录"
          @click="persistDraft(false); appStore.openCalendarEntryEditor(nextUnfilledEntry.id, nextUnfilledEntry.localDate)"
        >
          <span>下一条未填</span>
          <ArrowRight class="w-3 h-3" />
        </QdButton>
        <QdButton
          v-if="entry"
          variant="ghost"
          size="icon"
          title="删除记事"
          aria-label="删除记事"
          @click="deleteEntry"
        >
          <Trash2 class="w-4 h-4 text-destructive" :stroke-width="1.75" />
        </QdButton>
      </template>
    </PageHeader>

    <EmptyErrorState
      v-if="!entry"
      variant="error"
      message="未找到该日期记事"
      action-label="返回日历"
      @action="appStore.navigateTab('calendar')"
    />

    <MarkdownEditor
      v-else
      v-model="markdown"
      v-model:title="title"
      placeholder="记录今日事项（可留空，稍后补充）…"
      :save-status="saveStatus"
      source-type="calendar"
      :source-id="entry.id"
      :source-version="entry.version"
      @submit="persistDraft(true)"
      @open-ai="
        (p) =>
          appStore.openAiPanel({
            mode: 'context',
            sourceType: 'calendar',
            sourceId: entry!.id,
            sourceVersion: entry!.version,
            label: `${entry!.localDate} 记事`,
            text: p.text,
            selectionStart: p.selectionStart,
            selectionEnd: p.selectionEnd,
          })
      "
    >
      <template #footer-right>
        <button
          type="button"
          class="inline-flex items-center gap-1 font-medium cursor-pointer"
          :class="entry.filledStatus === 'filled' ? 'text-success' : 'text-primary hover:underline'"
          @click="toggleFilled"
        >
          <CheckCircle2 class="w-3 h-3" :stroke-width="2" />
          <span>{{ entry.filledStatus === 'filled' ? '已填写' : '标为已填写' }}</span>
        </button>
      </template>
    </MarkdownEditor>
  </div>
</template>
