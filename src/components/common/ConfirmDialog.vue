<script setup lang="ts">
import QdDialog from '@/components/ui/QdDialog.vue'
import QdButton from '@/components/ui/QdButton.vue'

withDefaults(
  defineProps<{
    open: boolean
    title: string
    description: string
    confirmLabel?: string
    cancelLabel?: string
    destructive?: boolean
  }>(),
  {
    confirmLabel: '确认',
    cancelLabel: '取消',
    destructive: false,
  }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  confirm: []
  cancel: []
}>()

function onCancel() {
  emit('update:open', false)
  emit('cancel')
}

function onConfirm() {
  emit('update:open', false)
  emit('confirm')
}
</script>

<template>
  <QdDialog
    :open="open"
    :title="title"
    :description="description"
    @update:open="emit('update:open', $event)"
  >
    <slot />
    <div class="mt-4 flex items-center justify-end gap-2">
      <QdButton variant="secondary" size="sm" @click="onCancel">
        {{ cancelLabel }}
      </QdButton>
      <QdButton
        :variant="destructive ? 'destructive' : 'primary'"
        size="sm"
        @click="onConfirm"
      >
        {{ confirmLabel }}
      </QdButton>
    </div>
  </QdDialog>
</template>
