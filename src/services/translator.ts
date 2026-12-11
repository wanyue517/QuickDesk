import type { ServiceProfile } from '@/types/models'
import { isTauriRuntime } from './bridge'
import { streamAiCompletion } from './aiClient'
import { toAiConfig } from './serviceProfiles'

export interface TranslationResult {
  ok: boolean
  translatedText: string
  detectedDirection: string
  providerLabel: string
  error?: string
}
export function detectTargetLanguage(text: string, pref: 'auto' | 'zh' | 'en'): 'zh' | 'en' {
  if (pref !== 'auto') return pref
  return (text.match(/[\u4e00-\u9fff]/g) || []).length / Math.max(1, text.replace(/\s/g, '').length) > .25 ? 'en' : 'zh'
}
// Bounded in-memory cache: never saves selected private text in the database.
const cache = new Map<string, string>()
const pending = new Map<string, Promise<string>>()
export async function translateText(text: string, options: { profile?: ServiceProfile; targetLang: 'auto' | 'zh' | 'en'; bypassCache?: boolean }): Promise<TranslationResult> {
  const clean = text.trim(), target = detectTargetLanguage(clean, options.targetLang)
  const direction = target === 'zh' ? '译为中文' : '译为英文'
  const p = options.profile
  const fail = (error: string): TranslationResult => ({ ok: false, translatedText: '', detectedDirection: direction, providerLabel: p?.name || '翻译', error })
  if (!clean) return fail('没有可翻译的内容')
  if (!p?.enabled) return fail('请在设置 → AI 与翻译服务中指定划词翻译服务')
  const profile = { ...p }
  const cacheKey = JSON.stringify([profile.id,profile.provider,profile.baseUrl,profile.model,profile.region,profile.accessId,target,clean])
  const success = (translatedText: string): TranslationResult => ({ ok: true, translatedText, detectedDirection: direction, providerLabel: profile.name })
  if (!options.bypassCache && cache.has(cacheKey)) return success(cache.get(cacheKey)!)
  const request = async () => {
    if (profile.provider === 'ai') {
      const res = await streamAiCompletion({ config: toAiConfig(profile),
        systemPrompt: target === 'zh' ? '准确自然地译为简体中文，只输出译文。' : 'Translate to English. Output only the translation.',
        userPrompt: clean, signal: new AbortController().signal, onChunk: () => {} })
      if (res.error || !res.text.trim()) throw new Error(res.error || 'AI 翻译失败')
      return res.text.trim()
    }
    if (!isTauriRuntime()) throw new Error('请在桌面客户端使用翻译服务')
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string>('profile_translate', { profile, text: clean, target })
  }
  try {
    let task = options.bypassCache ? undefined : pending.get(cacheKey)
    if (!task) {
      task = request()
      if (!options.bypassCache) pending.set(cacheKey, task)
    }
    try {
      const result = await task
      if (!result.trim()) return fail('接口未返回有效译文')
      if (!options.bypassCache) {
        if (cache.size >= 200) cache.delete(cache.keys().next().value!)
        cache.set(cacheKey, result)
      }
      return success(result)
    } finally {
      if (pending.get(cacheKey) === task) pending.delete(cacheKey)
    }
  } catch (error) { return fail(error instanceof Error ? error.message : String(error)) }
}
