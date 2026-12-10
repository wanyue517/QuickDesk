<script setup lang="ts">
import { computed } from 'vue'
import { PanelLeftOpen, Plus } from 'lucide-vue-next'
import QdButton from '@/components/ui/QdButton.vue'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import { cn } from '@/utils/cn'

const props = withDefaults(
  defineProps<{
    hasDetail: boolean
    sidebarWidthClass?: string
    emptyText?: string
    emptyActionLabel?: string
  }>(),
  {
    sidebarWidthClass: 'w-[264px]',
    emptyText: '选择左侧条目进行编辑',
    emptyActionLabel: undefined,
  }
)

const emit = defineEmits<{
  emptyAction: []
}>()

const appStore = useAppStore()
const dataStore = useDataStore()

const mode = computed(() => dataStore.settings.sidebarMode ?? 'default')

// Whether collapse toggle button should be shown (only in 'default' collapsible mode)
const canCollapse = computed(() => mode.value === 'default')

const isCollapsed = computed(() =>
  mode.value === 'default' ? appStore.secondarySidebarCollapsed : false
)

function toggleSidebar() {
  if (!canCollapse.value) return
  appStore.secondarySidebarCollapsed = !appStore.secondarySidebarCollapsed
}
</script>

<template>
  <div class="flex-1 min-h-0 flex overflow-hidden -m-[var(--app-content-padding)]">
    <!-- Mode: 'none' (No secondary sidebar — single full-width view switching cleanly) -->
    <template v-if="mode === 'none'">
      <section
        v-if="!hasDetail"
        class="flex-1 min-w-0 min-h-0 flex flex-col p-[var(--app-content-padding)]"
      >
        <slot name="list" :is-sidebar="false" />
      </section>
      <section
        v-else
        class="flex-1 min-w-0 min-h-0 flex flex-col p-[var(--app-content-padding)]"
      >
        <slot
          name="detail"
          :collapsed="false"
          :can-collapse="false"
          :toggle-sidebar="toggleSidebar"
        />
      </section>
    </template>

    <!-- Mode: 'default' (collapsible) or 'pinned' (always open) — fixed list width, ZERO layout jump -->
    <template v-else>
      <section
        :class="
          cn(
            'min-h-0 shrink-0 flex flex-col overflow-hidden transition-[width,opacity] duration-180 ease-out',
            isCollapsed
              ? 'w-0 opacity-0 pointer-events-none'
              : `${props.sidebarWidthClass} opacity-100 border-r border-border bg-card/45`
          )
        "
      >
        <div :class="cn('flex-1 min-h-0 flex flex-col p-[var(--app-content-padding)]', props.sidebarWidthClass)">
          <slot name="list" :is-sidebar="true" />
        </div>
      </section>

      <!-- Right Detail Pane or Stable Empty Placeholder -->
      <section class="flex-1 min-w-0 min-h-0 flex flex-col p-[var(--app-content-padding)] relative">
        <template v-if="hasDetail">
          <slot
            name="detail"
            :collapsed="isCollapsed"
            :can-collapse="canCollapse"
            :toggle-sidebar="toggleSidebar"
          />
        </template>

        <template v-else>
          <!-- Keep expand button accessible if user collapsed the sidebar while on placeholder -->
          <div v-if="canCollapse && isCollapsed" class="shrink-0 mb-2">
            <QdTooltip content="展开侧边栏">
              <QdButton
                variant="ghost"
                size="icon"
                class="text-muted-foreground"
                aria-label="展开侧边栏"
                @click="toggleSidebar"
              >
                <PanelLeftOpen class="w-[18px] h-[18px]" :stroke-width="1.75" />
              </QdButton>
            </QdTooltip>
          </div>

          <div class="flex-1 flex flex-col items-center justify-center text-center gap-3 px-6 select-none">
            <p class="text-[14px] leading-[22px] text-muted-foreground">
              {{ props.emptyText }}
            </p>
            <QdButton
              v-if="props.emptyActionLabel"
              variant="secondary"
              size="sm"
              @click="emit('emptyAction')"
            >
              <Plus class="w-4 h-4" :stroke-width="1.75" />
              <span>{{ props.emptyActionLabel }}</span>
            </QdButton>
          </div>
        </template>
      </section>
    </template>
  </div>
</template>
