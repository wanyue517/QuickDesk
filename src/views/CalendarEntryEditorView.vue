<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CheckCircle2, Trash2, ArrowRight, PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import PageHeader from '@/components/common/PageHeader.vue'
import MarkdownEditor from '@/components/common/MarkdownEditor.vue'
import EmptyErrorState from '@/components/common/EmptyErrorState.vue'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { formatChineseDateHeading } from '@/utils/dateUtils'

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
  dataStore.updateCalendarEntry(entry.value.id, {
    title: title.value,
    markdown: markdown.value,
  })
  saveStatus.value = 'saved'
  if (explicit) {
    appStore.showToast('已保存', { duration: 1500 })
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
  appStore.showToast(nextStatus === 'filled' ? '已标为完成' : '已标为待写', { duration: 1500 })
}

function deleteEntry() {
  if (!entry.value) return
  dataStore.softDeleteCalendarEntry(entry.value.id)
  appStore.activeCalendarEntryId = null
  appStore.showToast('已移至回收站')
}
</script>

<template>
  <div class="flex-1 min-h-0 flex flex-col">
    <PageHeader
      :title="entry ? formatChineseDateHeading(entry.localDate) : '每日记事'"
      show-back
      back-label="返回列表"
      @back="persistDraft(false); appStore.activeCalendarEntryId = null"
    >
      <template v-if="props.embedded" #leading>
        <QdTooltip :content="props.sidebarCollapsed ? '展开列表' : '收起列表'">
          <QdButton
            variant="ghost"
            size="icon"
            class="h-7 w-7 text-muted-foreground"
            @click="emit('toggleSidebar')"
          >
            <PanelLeftOpen v-if="props.sidebarCollapsed" class="w-4 h-4" :stroke-width="1.75" />
            <PanelLeftClose v-else class="w-4 h-4" :stroke-width="1.75" />
          </QdButton>
        </QdTooltip>
      </template>
      <template #actions>
        <QdButton
          v-if="nextUnfilledEntry"
          variant="ghost"
          size="sm"
          @click="persistDraft(false); appStore.openCalendarEntryEditor(nextUnfilledEntry.id, nextUnfilledEntry.localDate)"
        >
          <span>下一条</span>
          <ArrowRight class="w-3 h-3" />
        </QdButton>
        <QdButton
          v-if="entry"
          variant="ghost"
          size="icon"
          title="删除"
          aria-label="删除"
          @click="deleteEntry"
        >
          <Trash2 class="w-4 h-4 text-destructive" :stroke-width="1.75" />
        </QdButton>
      </template>
    </PageHeader>

    <EmptyErrorState
      v-if="!entry"
      variant="error"
      message="未找到该记事"
      action-label="返回列表"
      @action="appStore.activeCalendarEntryId = null"
    />

    <MarkdownEditor
      v-else
      v-model="markdown"
      v-model:title="title"
      placeholder="写点什么…"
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
            label: formatChineseDateHeading(entry!.localDate),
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
          <span>{{ entry.filledStatus === 'filled' ? '已完成' : '标为完成' }}</span>
        </button>
      </template>
    </MarkdownEditor>
  </div>
</template>
