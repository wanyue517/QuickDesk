import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import AiPanel from '@/components/common/AiPanel.vue'
import { useAppStore } from '@/stores/useAppStore'
import { useDataStore } from '@/stores/useDataStore'

describe('external selection AI context', () => {
  let cleanup: (() => void) | undefined

  afterEach(() => {
    cleanup?.()
    cleanup = undefined
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('shows the captured text, refreshes on repeated selections and removes the quote', async () => {
    vi.useFakeTimers()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const pinia = createPinia()
    const app = createApp(AiPanel)
    app.use(pinia)
    const store = useAppStore(pinia)
    const data = useDataStore(pinia)
    app.mount(host)
    cleanup = () => { app.unmount(); host.remove() }

    const first = '第一段选中的原文\n保留换行'
    store.openAiPanel({ mode: 'context', sourceType: 'selection', label: '第一段', text: first })
    await nextTick()
    expect(host.textContent).toContain('已引用选中文字')
    expect(host.textContent).toContain(first)
    const firstId = store.aiContext?.selectionSessionId
    expect(firstId).toBeTruthy()
    expect(data.aiSessions.some(s => s.scopeType === 'selection' && s.targetId === firstId)).toBe(true)

    const second = '第二次划词选中的内容'
    store.openAiPanel({ mode: 'context', sourceType: 'selection', label: '第二段', text: second })
    await nextTick()
    expect(host.textContent).toContain(second)
    expect(host.textContent).not.toContain(first)
    expect(store.aiContext?.selectionSessionId).not.toBe(firstId)
    expect(data.aiSessions.filter(s => s.scopeType === 'selection')).toHaveLength(2)

    host.querySelector<HTMLButtonElement>('button[aria-label="移除引用"]')?.click()
    await nextTick()
    expect(store.aiContext?.mode).toBe('global')
    expect(host.textContent).not.toContain(second)
    expect(host.textContent).not.toContain('已引用选中文字')
  })
})
