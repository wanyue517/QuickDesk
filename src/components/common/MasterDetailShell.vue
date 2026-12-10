<script setup lang="ts">
import { useAppStore } from '@/stores/useAppStore'
import { cn } from '@/utils/cn'

withDefaults(
  defineProps<{
    hasDetail: boolean
    sidebarWidthClass?: string
  }>(),
  {
    sidebarWidthClass: 'w-[236px]',
  }
)

const appStore = useAppStore()

function toggleSidebar() {
  appStore.secondarySidebarCollapsed = !appStore.secondarySidebarCollapsed
}
</script>

<template>
  <div class="flex-1 min-h-0 flex overflow-hidden -m-[var(--app-content-padding)]">
    <!-- Left List Pane: full width when no detail active, shrinks to collapsible sidebar when detail active -->
    <section
      v-if="!hasDetail || !appStore.secondarySidebarCollapsed"
      :class="
        cn(
          'min-h-0 flex flex-col p-[var(--app-content-padding)] transition-all duration-180',
          hasDetail
            ? `${sidebarWidthClass} shrink-0 border-r border-border bg-card/45`
            : 'flex-1 min-w-0'
        )
      "
    >
      <slot name="list" :is-sidebar="hasDetail" />
    </section>

    <!-- Right Detail / Editor Pane -->
    <section
      v-if="hasDetail"
      class="flex-1 min-w-0 min-h-0 flex flex-col p-[var(--app-content-padding)]"
    >
      <slot
        name="detail"
        :collapsed="appStore.secondarySidebarCollapsed"
        :toggle-sidebar="toggleSidebar"
      />
    </section>
  </div>
</template>
