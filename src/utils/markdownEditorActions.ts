export interface EditorSelection {
  start: number;
  end: number;
}

export interface EditorMutation {
  text: string;
  selection: EditorSelection;
}

function clampSelection(
  text: string,
  selection: EditorSelection | null | undefined,
): EditorSelection {
  const len = text.length;
  if (!selection) {
    return { start: len, end: len };
  }
  const a = Math.max(0, Math.min(len, selection.start));
  const b = Math.max(0, Math.min(len, selection.end));
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

function getSelectedLineBounds(text: string, selection: EditorSelection) {
  const blockStart = text.lastIndexOf('\n', Math.max(0, selection.start - 1)) + 1;
  const searchEndFrom =
    selection.end > selection.start && text[selection.end - 1] === '\n'
      ? selection.end - 1
      : selection.end;
  const nlAfter = text.indexOf('\n', searchEndFrom);
  const blockEnd = nlAfter === -1 ? text.length : nlAfter;
  return { blockStart, blockEnd };
}

export function applyInlineWrap(
  text: string,
  rawSelection: EditorSelection | null | undefined,
  prefix: string,
  suffix: string,
  placeholder: string,
): EditorMutation {
  const { start, end } = clampSelection(text, rawSelection);
  const selected = text.slice(start, end);

  if (
    selected.length >= prefix.length + suffix.length &&
    selected.startsWith(prefix) &&
    selected.endsWith(suffix)
  ) {
    const inner = selected.slice(prefix.length, selected.length - suffix.length);
    const nextText = `${text.slice(0, start)}${inner}${text.slice(end)}`;
    return {
      text: nextText,
      selection: { start, end: start + inner.length },
    };
  }

  const hasSurroundingPrefix =
    start >= prefix.length && text.slice(start - prefix.length, start) === prefix;
  const hasSurroundingSuffix =
    end + suffix.length <= text.length && text.slice(end, end + suffix.length) === suffix;

  if (hasSurroundingPrefix && hasSurroundingSuffix) {
    const nextText = `${text.slice(0, start - prefix.length)}${selected}${text.slice(end + suffix.length)}`;
    const nextStart = start - prefix.length;
    return {
      text: nextText,
      selection: { start: nextStart, end: nextStart + selected.length },
    };
  }

  if (end > start) {
    const nextText = `${text.slice(0, start)}${prefix}${selected}${suffix}${text.slice(end)}`;
    return {
      text: nextText,
      selection: { start: start + prefix.length, end: end + prefix.length },
    };
  }

  const nextText = `${text.slice(0, start)}${prefix}${placeholder}${suffix}${text.slice(end)}`;
  return {
    text: nextText,
    selection: {
      start: start + prefix.length,
      end: start + prefix.length + placeholder.length,
    },
  };
}

export function toggleHeading(
  text: string,
  rawSelection: EditorSelection | null | undefined,
  level: 1 | 2 | 3,
): EditorMutation {
  const selection = clampSelection(text, rawSelection);
  const { blockStart, blockEnd } = getSelectedLineBounds(text, selection);
  const line = text.slice(blockStart, blockEnd);
  const match = line.match(/^(#{1,6})\s+/);
  const currentLevel = match ? match[1].length : 0;
  const existingPrefixLen = match ? match[0].length : 0;

  const nextPrefix = currentLevel === level ? '' : `${'#'.repeat(level)} `;
  const lineBody = line.slice(existingPrefixLen);
  const nextLine = `${nextPrefix}${lineBody}`;
  const delta = nextPrefix.length - existingPrefixLen;
  const nextText = `${text.slice(0, blockStart)}${nextLine}${text.slice(blockEnd)}`;

  return {
    text: nextText,
    selection: {
      start: Math.max(blockStart, selection.start + delta),
      end: Math.max(blockStart, selection.end + delta),
    },
  };
}

export function toggleLinePrefix(
  text: string,
  rawSelection: EditorSelection | null | undefined,
  prefix: string,
): EditorMutation {
  const selection = clampSelection(text, rawSelection);
  const { blockStart, blockEnd } = getSelectedLineBounds(text, selection);
  const block = text.slice(blockStart, blockEnd);
  const lines = block.split('\n');

  const nonEmptyLines = lines.filter((line) => line.length > 0);
  const targetLines = nonEmptyLines.length > 0 ? nonEmptyLines : lines;
  const allPrefixed = targetLines.every((line) => line.startsWith(prefix));

  const transformed = lines.map((line) => {
    if (allPrefixed) {
      return line.startsWith(prefix) ? line.slice(prefix.length) : line;
    }
    return `${prefix}${line}`;
  });

  const nextBlock = transformed.join('\n');
  const nextText = `${text.slice(0, blockStart)}${nextBlock}${text.slice(blockEnd)}`;

  if (selection.start === selection.end) {
    const delta = allPrefixed ? (lines[0]?.startsWith(prefix) ? -prefix.length : 0) : prefix.length;
    const cursor = Math.max(blockStart, selection.start + delta);
    return {
      text: nextText,
      selection: { start: cursor, end: cursor },
    };
  }

  return {
    text: nextText,
    selection: {
      start: blockStart,
      end: blockStart + nextBlock.length,
    },
  };
}

export function toggleOrderedList(
  text: string,
  rawSelection: EditorSelection | null | undefined,
): EditorMutation {
  const selection = clampSelection(text, rawSelection);
  const { blockStart, blockEnd } = getSelectedLineBounds(text, selection);
  const block = text.slice(blockStart, blockEnd);
  const lines = block.split('\n');

  const nonEmptyLines = lines.filter((line) => line.length > 0);
  const targetLines = nonEmptyLines.length > 0 ? nonEmptyLines : lines;
  const allNumbered = targetLines.every((line) => /^\d+\.\s/.test(line));

  let index = 1;
  const transformed = lines.map((line) => {
    if (allNumbered) {
      return line.replace(/^\d+\.\s/, '');
    }
    if (lines.length > 1 && line.length === 0) {
      return line;
    }
    const prefix = `${index}. `;
    index += 1;
    return `${prefix}${line.replace(/^\d+\.\s/, '')}`;
  });

  const nextBlock = transformed.join('\n');
  const nextText = `${text.slice(0, blockStart)}${nextBlock}${text.slice(blockEnd)}`;

  if (selection.start === selection.end) {
    const firstOrigLen = lines[0]?.length ?? 0;
    const firstNewLen = transformed[0]?.length ?? 0;
    const cursor = Math.max(blockStart, selection.start + (firstNewLen - firstOrigLen));
    return {
      text: nextText,
      selection: { start: cursor, end: cursor },
    };
  }

  return {
    text: nextText,
    selection: {
      start: blockStart,
      end: blockStart + nextBlock.length,
    },
  };
}

export function insertCodeBlock(
  text: string,
  rawSelection: EditorSelection | null | undefined,
): EditorMutation {
  const { start, end } = clampSelection(text, rawSelection);
  const selected = text.slice(start, end);
  const before = text.slice(0, start);
  const after = text.slice(end);

  const leadingNewline = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
  const trailingNewline = after.length > 0 && !after.startsWith('\n') ? '\n' : '';

  const blockStartOffset = start + leadingNewline.length + 4;
  const snippet = `${leadingNewline}\`\`\`\n${selected}\n\`\`\`${trailingNewline}`;
  const nextText = `${before}${snippet}${after}`;

  return {
    text: nextText,
    selection: {
      start: blockStartOffset,
      end: blockStartOffset + selected.length,
    },
  };
}

export function insertHorizontalRule(
  text: string,
  rawSelection: EditorSelection | null | undefined,
): EditorMutation {
  const { start, end } = clampSelection(text, rawSelection);
  const before = text.slice(0, start);
  const after = text.slice(end);

  // 确保前文非空时在 `---` 前留出空行，避免上一行文字被 Markdown 识别为 Setext H2 二级标题
  const leadingNewline =
    before.length === 0 || before === '\n' || before.endsWith('\n\n')
      ? ''
      : before.endsWith('\n')
        ? '\n'
        : '\n\n';

  const trailingNewline = after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';

  const snippet = `${leadingNewline}---${trailingNewline}`;
  const nextText = `${before}${snippet}${after}`;
  const cursor = start + snippet.length;

  return {
    text: nextText,
    selection: { start: cursor, end: cursor },
  };
}

export function insertLink(
  text: string,
  rawSelection: EditorSelection | null | undefined,
  label: string,
  url: string,
): EditorMutation {
  const { start, end } = clampSelection(text, rawSelection);
  const trimmedUrl = url.trim();
  const trimmedLabel = label.trim() || trimmedUrl;
  const snippet = `[${trimmedLabel}](${trimmedUrl})`;
  const nextText = `${text.slice(0, start)}${snippet}${text.slice(end)}`;
  const cursor = start + snippet.length;
  return {
    text: nextText,
    selection: { start: cursor, end: cursor },
  };
}

export function insertAtSelection(
  text: string,
  rawSelection: EditorSelection | null | undefined,
  snippet: string,
): EditorMutation {
  const { start, end } = clampSelection(text, rawSelection);
  const before = text.slice(0, start);
  const after = text.slice(end);
  const prefix = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
  const suffix = after.length > 0 && !/^\s/.test(after) ? ' ' : '';
  const inserted = `${prefix}${snippet}${suffix}`;
  const nextText = `${before}${inserted}${after}`;
  const cursor = before.length + prefix.length + snippet.length;
  return {
    text: nextText,
    selection: { start: cursor, end: cursor },
  };
}

export function applySmartNewline(prevText: string, nextText: string): EditorMutation | null {
  if (nextText.length !== prevText.length + 1) return null;

  let diffIndex = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (diffIndex < minLen && prevText[diffIndex] === nextText[diffIndex]) {
    diffIndex += 1;
  }

  if (nextText[diffIndex] !== '\n') return null;
  if (
    prevText.slice(0, diffIndex) !== nextText.slice(0, diffIndex) ||
    prevText.slice(diffIndex) !== nextText.slice(diffIndex + 1)
  ) {
    return null;
  }

  const lineStart = prevText.lastIndexOf('\n', diffIndex - 1) + 1;
  const prevLine = prevText.slice(lineStart, diffIndex);

  const orderedMatch = prevLine.match(/^([ \t]*)(\d+)\.([ \t]+)(.*)$/);
  if (orderedMatch) {
    const indent = orderedMatch[1];
    const num = Number(orderedMatch[2]);
    const space = orderedMatch[3];
    const body = orderedMatch[4];
    if (body.trim().length === 0) {
      const cleaned = `${nextText.slice(0, lineStart)}${nextText.slice(diffIndex + 1)}`;
      return { text: cleaned, selection: { start: lineStart, end: lineStart } };
    }
    const continuation = `${indent}${num + 1}.${space}`;
    const inserted = `${nextText.slice(0, diffIndex + 1)}${continuation}${nextText.slice(diffIndex + 1)}`;
    const cursor = diffIndex + 1 + continuation.length;
    return { text: inserted, selection: { start: cursor, end: cursor } };
  }

  const unorderedMatch = prevLine.match(/^([ \t]*)([-*+])([ \t]+)(\[[ xX]\][ \t]+)?(.*)$/);
  if (unorderedMatch) {
    const indent = unorderedMatch[1];
    const bullet = unorderedMatch[2];
    const space = unorderedMatch[3];
    const taskPrefix = unorderedMatch[4] ? '[ ] ' : '';
    const body = unorderedMatch[5];
    if (body.trim().length === 0) {
      const cleaned = `${nextText.slice(0, lineStart)}${nextText.slice(diffIndex + 1)}`;
      return { text: cleaned, selection: { start: lineStart, end: lineStart } };
    }
    const continuation = `${indent}${bullet}${space}${taskPrefix}`;
    const inserted = `${nextText.slice(0, diffIndex + 1)}${continuation}${nextText.slice(diffIndex + 1)}`;
    const cursor = diffIndex + 1 + continuation.length;
    return { text: inserted, selection: { start: cursor, end: cursor } };
  }

  const quoteMatch = prevLine.match(/^((?:[ \t]{0,3}>[ \t]?)+)(.*)$/);
  if (quoteMatch) {
    const rawPrefix = quoteMatch[1];
    const body = quoteMatch[2];
    if (body.trim().length === 0) {
      const cleaned = `${nextText.slice(0, lineStart)}${nextText.slice(diffIndex + 1)}`;
      return { text: cleaned, selection: { start: lineStart, end: lineStart } };
    }
    const continuation = rawPrefix.endsWith(' ') ? rawPrefix : `${rawPrefix} `;
    const inserted = `${nextText.slice(0, diffIndex + 1)}${continuation}${nextText.slice(diffIndex + 1)}`;
    const cursor = diffIndex + 1 + continuation.length;
    return { text: inserted, selection: { start: cursor, end: cursor } };
  }

  return null;
}
