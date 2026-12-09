import type { AiAction, AiStructuredOutput } from '@/types/models'
import { isTauriRuntime, nativeBridge } from './bridge'
import { createUuid } from '@/utils/cn'
import { addDaysLocal, formatLocalDate, formatTimeHHmm, getWorkweekRange } from '@/utils/dateUtils'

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

function getLocalTimezoneOffsetString(now: Date): string {
  const offsetMin = -now.getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMin)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${sign}${hh}:${mm}`
}

/**
 * Builds a strict intent-routing system prompt injected with exact local calendar/time context.
 * Ensures AI understands natural Chinese/English requests like "明天早上9点提醒我配置数据库"
 * or "下周周一到周五每天写复盘" and emits strictly validated JSON actions.
 */
export function buildAiSystemPrompt(now = new Date(), hasContext = false): string {
  const today = formatLocalDate(now)
  const tomorrow = addDaysLocal(today, 1)
  const dayAfter = addDaysLocal(today, 2)
  const timeStr = formatTimeHHmm(now)
  const tzOffset = getLocalTimezoneOffsetString(now)
  const weekdaysCn = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  const todayWd = weekdaysCn[now.getDay()]
  const thisWeek = getWorkweekRange(0, now)
  const nextWeek = getWorkweekRange(1, now)

  return `你是 QuickDesk 桌面随手记的智能执行助手。你必须准确理解用户的真实意图，并严格遵守输出格式约束。

【当前本地时间参考（必须以此为准，严禁自行猜测日期）】
- 当前日期：${today}（${todayWd}）
- 当前时间：${timeStr}（时区 ${tzOffset}）
- 明天：${tomorrow}
- 后天：${dayAfter}
- 本周工作日（周一至周五）：${thisWeek.startDate} 至 ${thisWeek.endDate}
- 下周工作日（周一至周五）：${nextWeek.startDate} 至 ${nextWeek.endDate}

【严格意图路由规则】
1. 如果用户的意图是【创建记录/安排事项】（包括但不限于：设提醒、记待办/拆任务、写/建笔记、安排某天或某些星期/每周的日历记事、以及同时包含多个操作），你**必须且只能**输出一个标准 JSON 代码块（\`\`\`json ... \`\`\`），严禁在 JSON 外输出多余解释文字：
\`\`\`json
{
  "summary": "简短说明将创建的内容",
  "actions": [ ... ]
}
\`\`\`
可用的 action 类型（严格匹配字段名）：
- 创建提醒：{"type":"create_reminder","content":"提醒内容","fireAt":"YYYY-MM-DDTHH:mm:00${tzOffset}"}
- 创建待办（单条或多条）：{"type":"create_tasks","groupTitle":"可选分组名","tasks":[{"title":"待办标题","description":"可选说明","dueDate":"YYYY-MM-DD或null"}]}
- 创建笔记：{"type":"create_note","title":"笔记标题","markdown":"完整 Markdown 正文"}
- 创建指定日期记事：{"type":"create_calendar_entries","entries":[{"localDate":"YYYY-MM-DD","title":"标题","markdown":"可选正文"}]}
- 按日期范围与星期批量创建日历记事（如“下周工作日每天…”、“每周一三五…”）：{"type":"create_calendar_batch","startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","weekdays":[1,2,3,4,5],"titleTemplate":"标题模板","markdownTemplate":"可选正文模板"}
  （weekdays 说明：1=周一, 2=周二, 3=周三, 4=周四, 5=周五, 6=周六, 7=周日）

2. 示例：
- 用户说「明天早上9点提醒我配置数据库」→
\`\`\`json
{"summary":"创建 1 条提醒（${tomorrow} 09:00）","actions":[{"type":"create_reminder","content":"配置数据库","fireAt":"${tomorrow}T09:00:00${tzOffset}"}]}
\`\`\`
- 用户说「下周周一到周五每天记录项目进度」→
\`\`\`json
{"summary":"批量创建下周工作日 5 条日历记事","actions":[{"type":"create_calendar_batch","startDate":"${nextWeek.startDate}","endDate":"${nextWeek.endDate}","weekdays":[1,2,3,4,5],"titleTemplate":"项目进度记录","markdownTemplate":"## 今日进展\\n- \\n\\n## 待处理\\n- "}]}
\`\`\`

3. ${
    hasContext
      ? '如果用户的意图是对【当前选区/当前笔记】进行润色、精简、改写、翻译或问答（而非新建记录），请直接输出改写后的纯文本/Markdown，不要包裹 JSON。'
      : '只有当用户纯粹询问知识性问题、闲聊或要求改写文本且明确不涉及创建记录时，才直接输出纯文本回答。'
  }`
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
  const apiKey =
    overrideApiKey?.trim() ||
    (isTauriRuntime()
      ? hasSavedKey
        ? '__saved__'
        : ''
      : (await nativeBridge.getAiApiKeyForRequest()) || '')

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
 * Parse local/ISO datetime string safely into a valid UTC ISO string.
 */
function parseSafeDateTime(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  // Handle "YYYY-MM-DD HH:mm" or "YYYY-MM-DD HH:mm:ss" as local time
  const localMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/)
  if (localMatch) {
    const [, y, m, d, hh, mm, ss] = localMatch
    const dt = new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss || 0),
      0
    )
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString()
  }
  const dt = new Date(trimmed)
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString()
}

function normalizeSingleAction(raw: Record<string, unknown>): AiAction | null {
  const type = String(raw.type || '').trim()

  if (type === 'create_reminder') {
    const content = typeof raw.content === 'string' ? raw.content.trim().slice(0, 200) : ''
    const fireAtRaw = typeof raw.fireAt === 'string' ? raw.fireAt : typeof raw.fireAtIso === 'string' ? raw.fireAtIso : ''
    const fireAtIso = parseSafeDateTime(fireAtRaw)
    if (content && fireAtIso) {
      return { id: createUuid(), type: 'create_reminder', content, fireAtIso }
    }
    return null
  }

  if (type === 'create_tasks' && Array.isArray(raw.tasks)) {
    const tasks = raw.tasks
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
        id: createUuid(),
        type: 'create_tasks',
        groupTitle: typeof raw.groupTitle === 'string' && raw.groupTitle.trim() ? raw.groupTitle.trim().slice(0, 60) : undefined,
        tasks,
      }
    }
    return null
  }

  if (type === 'create_note') {
    const markdown = typeof raw.markdown === 'string' ? raw.markdown.trim() : typeof raw.content === 'string' ? raw.content.trim() : ''
    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 80) : ''
    if (markdown || title) {
      return {
        id: createUuid(),
        type: 'create_note',
        title: title || 'AI 生成笔记',
        markdown: markdown || title,
      }
    }
    return null
  }

  if (type === 'create_calendar_entries' && Array.isArray(raw.entries)) {
    const entries = raw.entries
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
      return { id: createUuid(), type: 'create_calendar_entries', entries }
    }
    return null
  }

  if (type === 'create_calendar_batch') {
    const startDate = typeof raw.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.startDate) ? raw.startDate : ''
    const endDate = typeof raw.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.endDate) ? raw.endDate : ''
    const weekdays = Array.isArray(raw.weekdays)
      ? raw.weekdays.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
      : [1, 2, 3, 4, 5]
    if (startDate && endDate && weekdays.length > 0) {
      return {
        id: createUuid(),
        type: 'create_calendar_batch',
        startDate,
        endDate,
        weekdays: Array.from(new Set(weekdays)).sort((a, b) => a - b),
        titleTemplate: typeof raw.titleTemplate === 'string' ? raw.titleTemplate.trim().slice(0, 120) : '',
        markdownTemplate: typeof raw.markdownTemplate === 'string' ? raw.markdownTemplate : '',
      }
    }
    return null
  }

  return null
}

function extractJsonString(raw: string): string | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced) return fenced[1].trim()
  const firstBrace = raw.indexOf('{')
  const lastBrace = raw.lastIndexOf('}')
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return raw.slice(firstBrace, lastBrace + 1).trim()
  }
  return null
}

/**
 * Local strict schema validation for structured AI outputs (PRD F09 / Interaction 6.2).
 * Supports multi-action JSON (`actions: [...]`) and legacy single-kind JSON.
 */
export function parseStructuredAiOutput(raw: string): AiStructuredOutput {
  const candidate = extractJsonString(raw)
  if (!candidate) return { kind: 'text', text: raw }

  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>

    // New unified multi-action format: { summary, actions: [...] }
    if (Array.isArray(parsed.actions)) {
      const actions = parsed.actions
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map(normalizeSingleAction)
        .filter((a): a is AiAction => a !== null)

      if (actions.length > 0) {
        return {
          kind: 'actions',
          summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : undefined,
          actions,
        }
      }
    }

    // Direct single-action object { type: "create_reminder", ... }
    if (typeof parsed.type === 'string') {
      const single = normalizeSingleAction(parsed)
      if (single) {
        return { kind: 'actions', actions: [single] }
      }
    }

    // Legacy single-kind format compatibility
    if (parsed.kind === 'tasks' && Array.isArray(parsed.tasks)) {
      const act = normalizeSingleAction({ type: 'create_tasks', ...parsed })
      if (act) return { kind: 'actions', actions: [act] }
    }
    if (parsed.kind === 'calendar' && Array.isArray(parsed.calendarEntries)) {
      const act = normalizeSingleAction({ type: 'create_calendar_entries', entries: parsed.calendarEntries })
      if (act) return { kind: 'actions', actions: [act] }
    }
    if (parsed.kind === 'reminders' && Array.isArray(parsed.reminders)) {
      const acts = parsed.reminders
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        .map((r) => normalizeSingleAction({ type: 'create_reminder', ...r }))
        .filter((a): a is AiAction => a !== null)
      if (acts.length > 0) return { kind: 'actions', actions: acts }
    }
  } catch {
    // Fallback to plain text output
  }

  return { kind: 'text', text: raw }
}
