import type { AiStructuredOutput } from '@/types/models'
import { isTauriRuntime, nativeBridge } from './bridge'

export interface AiRequestConfig {
  baseUrl: string
  model: string
  timeoutMs: number
}

export interface AiTestResult {
  ok: boolean
  status: 'ok' | 'auth_error' | 'rate_limit' | 'network_error' | 'timeout' | 'not_configured'
  message: string
  latencyMs?: number
}

function normalizeEndpoint(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  if (clean.endsWith('/chat/completions')) return clean
  return `${clean}/chat/completions`
}

async function callTauriAiProxy(params: {
  endpoint: string
  model: string
  systemPrompt: string
  userPrompt: string
  timeoutMs: number
  maxTokens?: number
  overrideApiKey?: string
}): Promise<{ status: number; body: string }> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<{ status: number; body: string }>('ai_chat_proxy', {
    endpoint: params.endpoint,
    model: params.model,
    systemPrompt: params.systemPrompt,
    userPrompt: params.userPrompt,
    timeoutMs: params.timeoutMs,
    maxTokens: params.maxTokens ?? null,
    overrideApiKey: params.overrideApiKey ?? null,
  })
}

export async function testAiConnection(
  config: AiRequestConfig,
  overrideApiKey?: string
): Promise<AiTestResult> {
  const hasSavedKey = await nativeBridge.hasAiApiKey()
  const apiKey = overrideApiKey?.trim() || (isTauriRuntime() ? (hasSavedKey ? '__saved__' : '') : (await nativeBridge.getAiApiKeyForRequest()) || '')
  if (!config.baseUrl.trim() || !config.model.trim() || !apiKey) {
    return {
      ok: false,
      status: 'not_configured',
      message: '请先填写 API Base URL、模型名称与 API Key',
    }
  }

  const start = performance.now()
  if (isTauriRuntime()) {
    try {
      const res = await callTauriAiProxy({
        endpoint: normalizeEndpoint(config.baseUrl),
        model: config.model.trim(),
        systemPrompt: 'You are a helpful assistant.',
        userPrompt: 'ping',
        timeoutMs: Math.min(config.timeoutMs || 15000, 15000),
        maxTokens: 4,
        overrideApiKey: overrideApiKey?.trim() || undefined,
      })
      const latencyMs = Math.round(performance.now() - start)
      if (res.status === 401 || res.status === 403) {
        return { ok: false, status: 'auth_error', message: '鉴权失败（401/403），请检查 API Key', latencyMs }
      }
      if (res.status === 429) {
        return { ok: false, status: 'rate_limit', message: '请求限流（429），请稍后再试', latencyMs }
      }
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, status: 'network_error', message: `接口返回异常状态码 (${res.status})`, latencyMs }
      }
      return {
        ok: true,
        status: 'ok',
        message: `连接成功（${latencyMs} ms）。提示：连接成功不代表所有模型均支持结构化输出。`,
        latencyMs,
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        status: msg.includes('超时') ? 'timeout' : 'network_error',
        message: msg || '网络异常，无法连接到目标接口',
      }
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), Math.min(config.timeoutMs || 15000, 15000))

  try {
    const res = await fetch(normalizeEndpoint(config.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: config.model.trim(),
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 4,
      }),
      signal: controller.signal,
    })
    clearTimeout(timer)
    const latencyMs = Math.round(performance.now() - start)

    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: 'auth_error', message: '鉴权失败（401/403），请检查 API Key', latencyMs }
    }
    if (res.status === 429) {
      return { ok: false, status: 'rate_limit', message: '请求限流（429），请稍后再试', latencyMs }
    }
    if (!res.ok) {
      return { ok: false, status: 'network_error', message: `接口返回异常状态码 (${res.status})`, latencyMs }
    }
    return {
      ok: true,
      status: 'ok',
      message: `连接成功（${latencyMs} ms）。提示：连接成功不代表所有模型均支持结构化输出。`,
      latencyMs,
    }
  } catch (err) {
    clearTimeout(timer)
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, status: 'timeout', message: '连接超时，请检查网络或代理设置' }
    }
    return { ok: false, status: 'network_error', message: '网络异常，无法连接到目标接口' }
  }
}

export async function streamAiCompletion(params: {
  config: AiRequestConfig
  systemPrompt: string
  userPrompt: string
  signal: AbortSignal
  onChunk: (chunk: string) => void
}): Promise<{ text: string; error?: string }> {
  if (!params.config.baseUrl.trim() || !params.config.model.trim()) {
    return { text: '', error: '请先在设置中填写 API Base URL 与模型名称。' }
  }

  // In Tauri Windows client: proxy via Rust reqwest to avoid WebView2 CORS blocks & keep API key in Rust
  if (isTauriRuntime()) {
    try {
      const res = await callTauriAiProxy({
        endpoint: normalizeEndpoint(params.config.baseUrl),
        model: params.config.model.trim(),
        systemPrompt: params.systemPrompt,
        userPrompt: params.userPrompt,
        timeoutMs: params.config.timeoutMs || 30000,
      })
      if (params.signal.aborted) {
        return { text: '', error: '已停止生成' }
      }
      if (res.status === 401 || res.status === 403) {
        return { text: '', error: '鉴权失败（401/403），请检查 API Key 是否有效。' }
      }
      if (res.status === 429) {
        return { text: '', error: '触发接口限流（429），请稍后重试。' }
      }
      if (res.status < 200 || res.status >= 300) {
        return { text: '', error: `接口错误（HTTP ${res.status}），请稍后重试。` }
      }
      const parsed = JSON.parse(res.body)
      const content = parsed?.choices?.[0]?.message?.content || ''
      if (content) params.onChunk(content)
      return { text: content }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { text: '', error: msg || '网络请求失败，请检查接口地址与网络连接。' }
    }
  }

  const apiKey = await nativeBridge.getAiApiKeyForRequest()
  if (!apiKey) {
    return { text: '', error: '尚未配置 AI 接口，请前往设置完成配置。' }
  }

  let res: Response
  try {
    res = await fetch(normalizeEndpoint(params.config.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: params.config.model.trim(),
        stream: true,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: params.userPrompt },
        ],
      }),
      signal: params.signal,
    })
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { text: '', error: '已停止生成' }
    }
    return { text: '', error: '网络请求失败，请检查接口地址与网络连接。' }
  }

  if (res.status === 401 || res.status === 403) {
    return { text: '', error: '鉴权失败（401/403），请检查 API Key 是否有效。' }
  }
  if (res.status === 429) {
    return { text: '', error: '触发接口限流（429），请稍后重试。' }
  }
  if (!res.ok) {
    return { text: '', error: `接口错误（HTTP ${res.status}），请稍后重试。` }
  }

  const reader = res.body?.getReader()
  if (!reader) {
    // Non-streaming fallback
    const json = await res.json().catch(() => null)
    const content = json?.choices?.[0]?.message?.content || ''
    if (content) params.onChunk(content)
    return { text: content }
  }

  const decoder = new TextDecoder('utf-8')
  let accumulated = ''
  let buffer = ''

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const data = trimmed.slice(5).trim()
        if (data === '[DONE]') continue
        try {
          const parsed = JSON.parse(data)
          const delta = parsed?.choices?.[0]?.delta?.content
          if (typeof delta === 'string' && delta.length > 0) {
            accumulated += delta
            params.onChunk(delta)
          }
        } catch {
          // ignore malformed SSE fragment
        }
      }
    }
    return { text: accumulated }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { text: accumulated, error: '已停止生成（保留已输出内容）' }
    }
    return { text: accumulated, error: '流式接收中断（保留已输出内容）' }
  }
}

/**
 * Local schema validation for structured AI outputs (PRD F09 / Interaction 6.2).
 * Never executes arbitrary code; validates types, dates, and bounds.
 */
export function parseStructuredAiOutput(raw: string): AiStructuredOutput {
  const fenced = raw.match(/```json\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : raw.trim()

  if (candidate.startsWith('{') && candidate.endsWith('}')) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>

      if (parsed.kind === 'tasks' && Array.isArray(parsed.tasks)) {
        const tasks = parsed.tasks
          .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object' && typeof (t as Record<string, unknown>).title === 'string'))
          .slice(0, 50)
          .map((t) => ({
            title: String(t.title).trim().slice(0, 200),
            description: typeof t.description === 'string' ? t.description.trim().slice(0, 500) : '',
            dueDate:
              typeof t.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate)
                ? t.dueDate
                : null,
          }))
          .filter((t) => t.title.length > 0)

        if (tasks.length > 0) {
          return {
            kind: 'tasks',
            groupTitle: typeof parsed.groupTitle === 'string' ? parsed.groupTitle.trim().slice(0, 60) : undefined,
            tasks,
          }
        }
      }

      if (parsed.kind === 'calendar' && Array.isArray(parsed.calendarEntries)) {
        const entries = parsed.calendarEntries
          .filter(
            (e): e is Record<string, unknown> =>
              Boolean(
                e &&
                  typeof e === 'object' &&
                  typeof (e as Record<string, unknown>).localDate === 'string' &&
                  /^\d{4}-\d{2}-\d{2}$/.test(String((e as Record<string, unknown>).localDate))
              )
          )
          .slice(0, 60)
          .map((e) => ({
            localDate: String(e.localDate),
            title: typeof e.title === 'string' ? e.title.trim().slice(0, 120) : '',
            markdown: typeof e.markdown === 'string' ? e.markdown : '',
          }))

        if (entries.length > 0) {
          return { kind: 'calendar', calendarEntries: entries }
        }
      }

      if (parsed.kind === 'reminders' && Array.isArray(parsed.reminders)) {
        const reminders = parsed.reminders
          .filter(
            (r): r is Record<string, unknown> =>
              Boolean(
                r &&
                  typeof r === 'object' &&
                  typeof (r as Record<string, unknown>).content === 'string' &&
                  typeof (r as Record<string, unknown>).fireAtIso === 'string' &&
                  !Number.isNaN(new Date(String((r as Record<string, unknown>).fireAtIso)).getTime())
              )
          )
          .slice(0, 20)
          .map((r) => ({
            content: String(r.content).trim().slice(0, 200),
            fireAtIso: new Date(String(r.fireAtIso)).toISOString(),
          }))
          .filter((r) => r.content.length > 0)

        if (reminders.length > 0) {
          return { kind: 'reminders', reminders }
        }
      }
    } catch {
      // Fallback to plain text output
    }
  }

  return { kind: 'text', text: raw }
}
