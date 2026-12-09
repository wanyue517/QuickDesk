import { ref } from 'vue'

/**
 * Guard keyboard handlers against Chinese/CJK IME composition events.
 * PRD / Interaction spec: never intercept Enter or Esc while composing.
 */
export function isImeComposing(e: KeyboardEvent, localComposing = false): boolean {
  return Boolean(localComposing || e.isComposing || e.keyCode === 229)
}

export function useImeGuard() {
  const isComposing = ref(false)

  const onCompositionStart = () => {
    isComposing.value = true
  }

  const onCompositionEnd = () => {
    // Some WebViews fire keydown right after compositionend in the same tick
    queueMicrotask(() => {
      isComposing.value = false
    })
  }

  const shouldIgnoreKey = (e: KeyboardEvent) => isImeComposing(e, isComposing.value)

  return {
    isComposing,
    onCompositionStart,
    onCompositionEnd,
    shouldIgnoreKey,
  }
}
