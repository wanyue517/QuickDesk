/**
 * Safe Markdown renderer & lossless round-trip utilities (PRD F03 / UI04).
 * Prohibits arbitrary HTML/script execution by escaping all raw HTML first.
 */

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Auto-extract title from first non-empty line or heading (max 40 chars, PRD F03).
 */
export function extractNoteTitle(explicitTitle: string, markdown: string): string {
  const trimmedTitle = explicitTitle.trim()
  if (trimmedTitle) return trimmedTitle.slice(0, 80)

  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  for (const rawLine of lines) {
    const cleaned = rawLine
      .trim()
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+]\s+\[[ xX]\]\s+/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/^>\s+/, '')
      .replace(/[*_`~]/g, '')
      .trim()
    if (cleaned) {
      return cleaned.length > 40 ? `${cleaned.slice(0, 40)}…` : cleaned
    }
  }
  return '无标题笔记'
}

export function extractPlainSnippet(markdown: string, maxLen = 80): string {
  const lines = markdown
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length <= 1) return ''
  const body = lines
    .slice(1)
    .join(' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`~>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!body) return ''
  return body.length > maxLen ? `${body.slice(0, maxLen)}…` : body
}

function renderInline(escaped: string): string {
  let out = escaped
  // Inline code first (protect content)
  const codeSpans: string[] = []
  out = out.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSpans.length
    codeSpans.push(`<code>${code}</code>`)
    return `@@CODE_${idx}@@`
  })

  // Links [label](url) - allow only http/https/mailto
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
    const safeUrl = url.trim()
    if (/^(https?:\/\/|mailto:)/i.test(safeUrl)) {
      return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`
    }
    return `${label} (${safeUrl})`
  })

  // Bold, italic, strikethrough
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>')

  // Restore inline code
  out = out.replace(/@@CODE_(\d+)@@/g, (_, idx) => codeSpans[Number(idx)] || '')
  return out
}

/**
 * Render Markdown to sanitized HTML for visual preview/editing.
 * Task list checkboxes include data-task-line index so users can toggle them cleanly.
 */
export function renderMarkdownToSafeHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let inCodeBlock = false
  let codeLang = ''
  let codeLines: string[] = []
  let listMode: 'ul' | 'ol' | 'task' | null = null

  const closeList = () => {
    if (listMode === 'ul' || listMode === 'task') html.push('</ul>')
    else if (listMode === 'ol') html.push('</ol>')
    listMode = null
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fenceMatch = line.match(/^```(\w*)\s*$/)
    if (fenceMatch) {
      closeList()
      if (!inCodeBlock) {
        inCodeBlock = true
        codeLang = fenceMatch[1] || ''
        codeLines = []
      } else {
        const langAttr = codeLang ? ` data-lang="${escapeHtml(codeLang)}"` : ''
        html.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
        inCodeBlock = false
        codeLang = ''
        codeLines = []
      }
      continue
    }

    if (inCodeBlock) {
      codeLines.push(line)
      continue
    }

    if (!line.trim()) {
      closeList()
      continue
    }

    if (/^---+$|^\*\*\*+$/.test(line.trim())) {
      closeList()
      html.push('<hr />')
      continue
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/)
    if (headingMatch) {
      closeList()
      const level = headingMatch[1].length
      html.push(`<h${level}>${renderInline(escapeHtml(headingMatch[2]))}</h${level}>`)
      continue
    }

    const quoteMatch = line.match(/^>\s?(.*)$/)
    if (quoteMatch) {
      closeList()
      html.push(`<blockquote>${renderInline(escapeHtml(quoteMatch[1]))}</blockquote>`)
      continue
    }

    const taskMatch = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/)
    if (taskMatch) {
      if (listMode !== 'task') {
        closeList()
        html.push('<ul class="qd-task-list" style="list-style:none;padding-left:2px;">')
        listMode = 'task'
      }
      const checked = taskMatch[1].toLowerCase() === 'x'
      html.push(
        `<li class="flex items-start gap-2 my-1"><input type="checkbox" data-task-line="${i}" ${checked ? 'checked' : ''} class="mt-1 accent-[var(--primary)] cursor-pointer" /><span class="${checked ? 'line-through text-muted-foreground' : ''}">${renderInline(escapeHtml(taskMatch[2]))}</span></li>`
      )
      continue
    }

    const ulMatch = line.match(/^\s*[-*+]\s+(.*)$/)
    if (ulMatch) {
      if (listMode !== 'ul') {
        closeList()
        html.push('<ul>')
        listMode = 'ul'
      }
      html.push(`<li>${renderInline(escapeHtml(ulMatch[1]))}</li>`)
      continue
    }

    const olMatch = line.match(/^\s*\d+\.\s+(.*)$/)
    if (olMatch) {
      if (listMode !== 'ol') {
        closeList()
        html.push('<ol>')
        listMode = 'ol'
      }
      html.push(`<li>${renderInline(escapeHtml(olMatch[1]))}</li>`)
      continue
    }

    closeList()
    html.push(`<p>${renderInline(escapeHtml(line))}</p>`)
  }

  if (inCodeBlock) {
    html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
  }
  closeList()

  return html.join('\n')
}

export function toggleMarkdownTaskLine(markdown: string, lineIndex: number): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  if (lineIndex < 0 || lineIndex >= lines.length) return markdown
  const line = lines[lineIndex]
  if (/^\s*[-*]\s+\[ \]/.test(line)) {
    lines[lineIndex] = line.replace(/\[ \]/, '[x]')
  } else if (/^\s*[-*]\s+\[[xX]\]/.test(line)) {
    lines[lineIndex] = line.replace(/\[[xX]\]/, '[ ]')
  }
  return lines.join('\n')
}

export interface NoteTemplate {
  id: 'code' | 'link' | 'meeting' | 'decision'
  label: string
  title: string
  markdown: string
}

export const NOTE_TEMPLATES: NoteTemplate[] = [
  {
    id: 'code',
    label: '代码片段',
    title: '代码片段',
    markdown: '# 代码片段\n\n用途说明：\n\n```ts\n// 在此粘贴代码\n```\n',
  },
  {
    id: 'link',
    label: '链接收藏',
    title: '链接收藏',
    markdown: '# 链接收藏\n\n- 链接：[标题](https://example.com)\n- 备注：\n',
  },
  {
    id: 'meeting',
    label: '会议记录',
    title: '会议记录',
    markdown: '# 会议记录\n\n## 要点\n- \n\n## 行动项\n- [ ] \n',
  },
  {
    id: 'decision',
    label: '决策记录',
    title: '决策记录',
    markdown: '# 决策记录\n\n## 背景\n\n## 结论\n\n## 后续跟进\n- [ ] \n',
  },
]
