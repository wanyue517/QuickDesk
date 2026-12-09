<script setup lang="ts">
import {
  Home,
  FileText,
  ListTodo,
  Bell,
  CalendarDays,
  Clipboard,
  Settings,
} from 'lucide-vue-next'
import QdTooltip from '@/components/ui/QdTooltip.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'
import type { NavTab } from '@/types/models'
import { cn } from '@/utils/cn'

const appStore = useAppStore()
const dataStore = useDataStore()

interface NavItem {
  id: Exclude<NavTab, 'settings'>
  label: string
  shortcut: string
  icon: typeof Home
}

const navItems: NavItem[] = [
  { id: 'home', label: '首页 / 快速记录', shortcut: 'Ctrl+1', icon: Home },
  { id: 'notes', label: '笔记', shortcut: 'Ctrl+2', icon: FileText },
  { id: 'todos', label: '待办', shortcut: 'Ctrl+3', icon: ListTodo },
  { id: 'reminders', label: '提醒', shortcut: 'Ctrl+4', icon: Bell },
  { id: 'calendar', label: '日历记事', shortcut: 'Ctrl+5', icon: CalendarDays },
  { id: 'clipboard', label: '剪贴板历史', shortcut: 'Ctrl+6', icon: Clipboard },
]
</script>

<template>
  <nav
    aria-label="主导航"
    class="w-[var(--app-rail-width)] shrink-0 bg-app-rail border-r border-border flex flex-col items-center py-1.5 select-none"
  >
    <!-- 6 Primary Nav Entries: scrollable on W02 min height -->
    <div class="flex-1 w-full flex flex-col items-center gap-0.5 overflow-y-auto overflow-x-hidden min-h-0">
      <QdTooltip
        v-for="item in navItems"
        :key="item.id"
        :content="`${item.label} (${item.shortcut})`"
        side="right"
      >
        <button
          type="button"
          :aria-label="item.label"
          :aria-current="appStore.activeTab === item.id ? 'page' : undefined"
          :class="
            cn(
              'relative w-9 h-8 rounded-[var(--radius)] flex items-center justify-center transition-all duration-120 cursor-pointer shrink-0',
              'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1',
              appStore.activeTab === item.id
                ? 'bg-accent text-accent-foreground shadow-2xs before:content-[\'\'] before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-[2.5px] before:rounded-r-full before:bg-primary'
                : 'text-muted-foreground hover:bg-muted/90 hover:text-foreground'
            )
          "
          @click="appStore.navigateTab(item.id)"
        >
          <component :is="item.icon" class="w-[18px] h-[18px]" :stroke-width="1.75" />
          <!-- Subtle dot for overdue reminders (accompanied by text badge in header/list) -->
          <span
            v-if="item.id === 'reminders' && dataStore.dueReminders.length > 0"
            class="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-warning"
            aria-hidden="true"
          />
        </button>
      </QdTooltip>
    </div>

    <!-- Settings pinned at bottom -->
    <div class="pt-1.5 mt-1 border-t border-border/60 w-full flex justify-center shrink-0">
      <QdTooltip content="设置" side="right">
        <button
          type="button"
          aria-label="设置"
          :aria-current="appStore.activeTab === 'settings' ? 'page' : undefined"
          :class="
            cn(
              'w-9 h-8 rounded-[var(--radius)] flex items-center justify-center transition-colors duration-120 cursor-pointer',
              'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1',
              appStore.activeTab === 'settings'
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )
          "
          @click="appStore.openSettings()"
        >
          <Settings class="w-[18px] h-[18px]" :stroke-width="1.75" />
        </button>
      </QdTooltip>
    </div>
  </nav>
</template>
