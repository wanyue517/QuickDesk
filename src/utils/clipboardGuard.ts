import type { ClipboardFormat, ClipboardItem } from '@/types/models'

export const CLIPBOARD_MAX_BYTES = 256 * 1024 // 256 KiB (PRD F07)

export function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length
  }
  return text.length * 2
}

export function computeContentHash(content: string): string {
  // Fast deterministic FNV-1a 64-bit-like hex hash for local dedup
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < content.length; i++) {
    const c = content.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= c ^ (i & 0xff)
    h2 = Math.imul(h2, 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

export function detectClipboardFormat(content: string): ClipboardFormat {
  const trimmed = content.trim()
  if (/^https?:\/\/\S+$/i.test(trimmed)) return 'url'
  if (
    /^(import |export |const |let |function |class |def |SELECT |INSERT |UPDATE |DELETE |CREATE TABLE |\{[\s\S]*\}|<[a-z]+[\s>])/i.test(
      trimmed
    ) ||
    (trimmed.includes('\n') && /[;{}()=>]/.test(trimmed))
  ) {
    return 'code'
  }
  return 'text'
}

/**
 * Best-effort check for common secret/token patterns (PRD F07: does not claim 100% accuracy).
 */
export function looksLikeSensitiveToken(content: string): boolean {
  const trimmed = content.trim()
  if (trimmed.length < 16 || trimmed.includes('\n')) return false
  return (
    /^sk-[A-Za-z0-9_-]{20,}$/.test(trimmed) ||
    /^ghp_[A-Za-z0-9]{30,}$/.test(trimmed) ||
    /^AKIA[0-9A-Z]{16}$/.test(trimmed) ||
    /^eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed)
  )
}

/**
 * Enforce clipboard capacity policy (PRD F07 / A07):
 * - Normal (unpinned) history capped at `historyLimit` (100/200/500), newest first.
 * - Pinned items are retained independently up to `pinnedLimit` (default 200).
 */
export function enforceClipboardLimits(
  items: ClipboardItem[],
  historyLimit: number,
  pinnedLimit = 200
): ClipboardItem[] {
  const pinned = items
    .filter((i) => i.pinned)
    .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
    .slice(0, pinnedLimit)

  const normal = items
    .filter((i) => !i.pinned)
    .sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
    .slice(0, historyLimit)

  return [...pinned, ...normal].sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
}
