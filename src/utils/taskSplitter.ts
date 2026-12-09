import type { SplitResult, TaskCandidate } from '@/types/models'
import { createUuid } from './cn'

/**
 * Local smart todo splitter (Interaction Design 5.2).
 * Handles:
 * - Explicit ordered/unordered/checkbox lists -> high confidence
 * - Indented continuation lines / descriptions attached to previous item
 * - Lead-in header lines ("今天需要完成：") excluded from task list
 * - Semicolon separated items -> medium confidence preview
 * - Version numbers, dates, URLs, code blocks -> conservative (not mis-split)
 * - Soft-wrapped sentence continuations -> merged into single task
 */

const EXPLICIT_LIST_RE = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.、)]\s+|[（(][一二三四五六七八九十\d]+[)）]\s*)/
const URL_RE = /^https?:\/\/\S+$/i
const VERSION_RE = /^v?\d+\.\d+(?:\.\d+)*$/i
const DATE_LINE_RE = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/
const LEAD_IN_RE = /[:：]\s*$/
const ACTION_VERB_RE = /^(检查|修复|联系|提交|确认|更新|整理|完成|安排|发送|回复|测试|编写|排查|沟通|优化|准备|同步|评审|跟进)/
const CONTINUATION_START_RE = /^(需要|并且|并|而且|同时|注意|包含|以及|其中|以便|用于|避免|确保)/
const INCOMPLETE_END_RE = /[，,、:：（(]$/

export const MAX_BATCH_TODOS = 200

function isNonTaskLiteral(line: string): boolean {
  const t = line.trim()
  return URL_RE.test(t) || VERSION_RE.test(t) || DATE_LINE_RE.test(t)
}

export function splitTextToTodos(rawText: string): SplitResult {
  const normalized = rawText.replace(/\r\n/g, '\n').trim()
  if (!normalized) {
    return {
      candidates: [],
      confidence: 'low',
      reason: '没有可解析的文本',
      suggestedMode: 'single',
    }
  }

  // Code fence check: never split inside code blocks
  if (/^```[\s\S]*```$/m.test(normalized)) {
    return {
      candidates: [
        {
          id: createUuid(),
          title: normalized.split('\n')[0].replace(/^```/, '').trim() || '处理代码片段',
          description: normalized,
          checked: true,
          sourceFragment: normalized,
        },
      ],
      confidence: 'low',
      reason: '包含代码块，已保守保留为单条',
      suggestedMode: 'note',
    }
  }

  const rawLines = normalized.split('\n')
  const nonEmptyLines = rawLines.filter((l) => l.trim().length > 0)

  if (nonEmptyLines.length === 0) {
    return { candidates: [], confidence: 'low', reason: '空白内容', suggestedMode: 'single' }
  }

  // Check if all lines are URLs / versions / dates -> never split by numbering
  if (nonEmptyLines.every((l) => isNonTaskLiteral(l))) {
    return {
      candidates: [
        {
          id: createUuid(),
          title: nonEmptyLines[0].trim(),
          description: nonEmptyLines.slice(1).join('\n'),
          checked: true,
          sourceFragment: normalized,
        },
      ],
      confidence: 'low',
      reason: '检测到版本号、日期或链接，不按列表自动拆分',
      suggestedMode: 'note',
    }
  }

  // 1. Single line case (check Chinese/English semicolons)
  if (nonEmptyLines.length === 1) {
    const single = nonEmptyLines[0].trim()
    const cleanSingle = single.replace(EXPLICIT_LIST_RE, '').trim()
    const semiParts = cleanSingle
      .split(/[；;]/)
      .map((s) => s.trim())
      .filter(Boolean)

    if (semiParts.length >= 2 && semiParts.every((p) => p.length >= 2 && !URL_RE.test(p))) {
      return {
        candidates: semiParts.slice(0, MAX_BATCH_TODOS).map((p) => ({
          id: createUuid(),
          title: p,
          description: '',
          checked: true,
          sourceFragment: p,
        })),
        confidence: 'medium',
        reason: `按分号识别出 ${semiParts.length} 条候选待办，请确认`,
        suggestedMode: 'group',
      }
    }

    return {
      candidates: [
        {
          id: createUuid(),
          title: cleanSingle || single,
          description: '',
          checked: true,
          sourceFragment: single,
        },
      ],
      confidence: 'high',
      reason: '单条待办',
      suggestedMode: 'single',
    }
  }

  // 2. Multi-line explicit list detection
  let explicitCount = 0
  let firstExplicitIndent: number | null = null
  const explicitItems: TaskCandidate[] = []
  let skippedLeadIn = false

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i]
    const trimmed = rawLine.trim()
    if (!trimmed) continue

    // Ignore lead-in line like "今天需要完成：" before explicit list
    if (explicitCount === 0 && LEAD_IN_RE.test(trimmed) && i + 1 < rawLines.length) {
      const nextNonEmpty = rawLines.slice(i + 1).find((l) => l.trim().length > 0)
      if (nextNonEmpty && EXPLICIT_LIST_RE.test(nextNonEmpty)) {
        skippedLeadIn = true
        continue
      }
    }

    const match = rawLine.match(EXPLICIT_LIST_RE)
    if (match && !isNonTaskLiteral(trimmed)) {
      const indent = match[1].length
      if (firstExplicitIndent === null) firstExplicitIndent = indent

      if (indent > firstExplicitIndent && explicitItems.length > 0) {
        // Sub-item attached to previous item description
        const prev = explicitItems[explicitItems.length - 1]
        prev.description = prev.description ? `${prev.description}\n${trimmed}` : trimmed
      } else {
        explicitCount++
        const content = rawLine.slice(match[0].length).trim()
        explicitItems.push({
          id: createUuid(),
          title: content || trimmed,
          description: '',
          checked: true,
          sourceFragment: rawLine,
        })
      }
    } else if (explicitItems.length > 0) {
      // Indented or continuation description for previous explicit item
      const prev = explicitItems[explicitItems.length - 1]
      prev.description = prev.description ? `${prev.description}\n${trimmed}` : trimmed
    }
  }

  if (explicitCount >= 2) {
    return {
      candidates: explicitItems.slice(0, MAX_BATCH_TODOS),
      confidence: 'high',
      reason: skippedLeadIn
        ? `识别出 ${explicitItems.length} 条明确列表项（已保留引导语与缩进说明）`
        : `识别出 ${explicitItems.length} 条明确列表项`,
      suggestedMode: 'group',
    }
  }

  // 3. Multi-line without explicit markers: conservative semantic heuristic
  const merged: TaskCandidate[] = []
  for (let i = 0; i < nonEmptyLines.length; i++) {
    const raw = nonEmptyLines[i]
    const trimmed = raw.trim()
    const leadingSpaces = raw.length - raw.trimStart().length

    if (i === 0 && LEAD_IN_RE.test(trimmed) && nonEmptyLines.length > 2) {
      continue
    }

    const prev = merged[merged.length - 1]
    const shouldMergeWithPrev =
      prev &&
      (leadingSpaces >= 2 ||
        INCOMPLETE_END_RE.test(prev.title) ||
        CONTINUATION_START_RE.test(trimmed) ||
        (nonEmptyLines.length === 2 && !ACTION_VERB_RE.test(trimmed)))

    if (shouldMergeWithPrev && prev) {
      prev.description = prev.description ? `${prev.description}\n${trimmed}` : trimmed
      prev.sourceFragment = `${prev.sourceFragment || prev.title}\n${raw}`
    } else {
      merged.push({
        id: createUuid(),
        title: trimmed,
        description: '',
        checked: true,
        sourceFragment: raw,
      })
    }
  }

  if (merged.length === 1) {
    return {
      candidates: merged,
      confidence: 'medium',
      reason: '合并为 1 条待办（含补充说明）',
      suggestedMode: 'single',
    }
  }

  // Multiple unlabeled lines -> always medium confidence so user confirms in U06
  return {
    candidates: merged.slice(0, MAX_BATCH_TODOS),
    confidence: 'medium',
    reason: `无显式编号，识别出 ${merged.length} 条候选，请确认或合并`,
    suggestedMode: 'group',
  }
}
