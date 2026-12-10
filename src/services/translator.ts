import { isTauriRuntime } from './bridge'
import { streamAiCompletion, type AiRequestConfig } from './aiClient'

export interface TranslationOptions {
  provider: 'builtin' | 'ai' | 'custom'
  targetLang: 'auto' | 'zh' | 'en'
  customUrl?: string
  aiConfig?: AiRequestConfig
}

export interface TranslationResult {
  ok: boolean
  translatedText: string
  detectedDirection: string
  providerLabel: string
  error?: string
}

// Lightweight built-in offline dictionary for instant fallback without internet
const OFFLINE_DICT: Record<string, string> = {
  hello: '你好',
  world: '世界',
  database: '数据库',
  config: '配置',
  configuration: '配置',
  reminder: '提醒',
  note: '笔记',
  task: '待办任务',
  todo: '待办事项',
  calendar: '日历',
  clipboard: '剪贴板',
  settings: '设置',
  search: '搜索',
  translate: '翻译',
  translation: '翻译',
  update: '更新',
  error: '错误',
  warning: '警告',
  success: '成功',
  failed: '失败',
  loading: '加载中',
  save: '保存',
  cancel: '取消',
  delete: '删除',
  confirm: '确认',
  deploy: '部署',
  release: '发布',
  build: '构建',
  test: '测试',
  debug: '调试',
  fix: '修复',
  feature: '功能',
  document: '文档',
  schedule: '日程安排',
  meeting: '会议',
  summary: '总结',
  review: '复盘 / 评审',
}

export function detectTargetLanguage(text: string, pref: 'auto' | 'zh' | 'en'): 'zh' | 'en' {
  if (pref === 'zh' || pref === 'en') return pref
  const cjkMatches = text.match(/[\u4e00-\u9fff]/g) || []
  const ratio = cjkMatches.length / Math.max(1, text.replace(/\s/g, '').length)
  return ratio > 0.25 ? 'en' : 'zh'
}

async function httpGetText(url: string): Promise<string> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string>('http_get_proxy', { url })
  }
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

async function translateBuiltin(text: string, target: 'zh' | 'en'): Promise<string> {
  const trimmed = text.trim()
  const lower = trimmed.toLowerCase()

  // 1. Instant offline lookup for single common words when translating to zh
  if (target === 'zh' && OFFLINE_DICT[lower]) {
    return OFFLINE_DICT[lower]
  }

  // 2. In Tauri client: use Rust multi-source China-direct translator (Bing/Edge -> Youdao -> MyMemory)
  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      const translated = await invoke<string>('builtin_translate', {
        text: trimmed.slice(0, 1500),
        target,
      })
      if (translated && translated.trim()) {
        return translated.trim()
      }
    } catch {
      // Fall through to offline word-by-word lookup
    }
  } else {
    // Browser preview fallback
    const srcLang = target === 'zh' ? 'en' : 'zh-CN'
    const dstLang = target === 'zh' ? 'zh-CN' : 'en'
    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(trimmed.slice(0, 500))}&langpair=${srcLang}|${dstLang}`
      const raw = await httpGetText(url)
      const json = JSON.parse(raw) as {
        responseData?: { translatedText?: string }
      }
      const translated = json?.responseData?.translatedText?.trim()
      if (translated && translated.toLowerCase() !== trimmed.toLowerCase()) {
        return translated
      }
    } catch {
      // Fall through
    }
  }

  // 3. Offline fallback if completely disconnected
  if (target === 'zh') {
    const words = trimmed.split(/\s+/)
    const mapped = words.map((w) => OFFLINE_DICT[w.toLowerCase().replace(/[^a-z]/g, '')] || w)
    if (mapped.join(' ') !== trimmed) {
      return mapped.join(' ')
    }
  }

  throw new Error('翻译失败，请检查网络连接或在设置中切换为 AI 翻译')
}

export async function translateText(
  text: string,
  options: TranslationOptions
): Promise<TranslationResult> {
  const clean = text.trim()
  if (!clean) {
    return {
      ok: false,
      translatedText: '',
      detectedDirection: '',
      providerLabel: '翻译',
      error: '没有可翻译的内容',
    }
  }

  const target = detectTargetLanguage(clean, options.targetLang)
  const direction = target === 'zh' ? '译为中文' : '译为英文'

  // Provider: AI
  if (options.provider === 'ai') {
    if (!options.aiConfig?.baseUrl || !options.aiConfig?.model) {
      return {
        ok: false,
        translatedText: '',
        detectedDirection: direction,
        providerLabel: 'AI 翻译',
        error: '请先在设置中配置 AI 服务',
      }
    }
    const controller = new AbortController()
    const res = await streamAiCompletion({
      config: options.aiConfig,
      systemPrompt:
        target === 'zh'
          ? '你是一位专业翻译。请将用户提供的文本准确、自然地翻译为简体中文，只输出译文本身，不要添加任何解释。'
          : 'You are a professional translator. Translate the user text accurately and naturally into English. Output only the translation with no extra commentary.',
      userPrompt: clean,
      signal: controller.signal,
      onChunk: () => {},
    })
    if (res.error || !res.text.trim()) {
      return {
        ok: false,
        translatedText: '',
        detectedDirection: direction,
        providerLabel: 'AI 翻译',
        error: res.error || 'AI 翻译失败',
      }
    }
    return {
      ok: true,
      translatedText: res.text.trim(),
      detectedDirection: direction,
      providerLabel: 'AI 翻译',
    }
  }

  // Provider: Custom HTTP endpoint
  if (options.provider === 'custom') {
    const endpoint = options.customUrl?.trim()
    if (!endpoint) {
      return {
        ok: false,
        translatedText: '',
        detectedDirection: direction,
        providerLabel: '自定义翻译',
        error: '请先在设置中填写自定义翻译接口地址',
      }
    }
    try {
      const url = endpoint.includes('{text}')
        ? endpoint
            .replace('{text}', encodeURIComponent(clean))
            .replace('{to}', target)
        : `${endpoint}${endpoint.includes('?') ? '&' : '?'}text=${encodeURIComponent(clean)}&to=${target}`
      const raw = await httpGetText(url)
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>
        const out =
          (typeof parsed.translatedText === 'string' && parsed.translatedText) ||
          (typeof parsed.result === 'string' && parsed.result) ||
          (typeof parsed.data === 'string' && parsed.data) ||
          raw
        return {
          ok: true,
          translatedText: out.trim(),
          detectedDirection: direction,
          providerLabel: '自定义翻译',
        }
      } catch {
        return {
          ok: true,
          translatedText: raw.trim(),
          detectedDirection: direction,
          providerLabel: '自定义翻译',
        }
      }
    } catch (err) {
      return {
        ok: false,
        translatedText: '',
        detectedDirection: direction,
        providerLabel: '自定义翻译',
        error: err instanceof Error ? err.message : '自定义翻译接口请求失败',
      }
    }
  }

  // Provider: Built-in
  try {
    const translated = await translateBuiltin(clean, target)
    return {
      ok: true,
      translatedText: translated,
      detectedDirection: direction,
      providerLabel: '内置翻译',
    }
  } catch (err) {
    return {
      ok: false,
      translatedText: '',
      detectedDirection: direction,
      providerLabel: '内置翻译',
      error: err instanceof Error ? err.message : '翻译失败',
    }
  }
}
