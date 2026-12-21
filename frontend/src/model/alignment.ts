import type { VerticalTextAlignment } from './state';

export type TextAlignment = 1 | 2 | 4;

export const TEXT_ALIGNMENTS: { value: TextAlignment; label: string }[] = [
  { value: 1, label: 'По левому краю' },
  { value: 2, label: 'По центру' },
  { value: 4, label: 'По правому краю' },
];

export function isTextAlignment(value: unknown): value is TextAlignment {
  return value === 1 || value === 2 || value === 4;
}

export function parseTextAlignment(raw: string | undefined): TextAlignment | undefined {
  if (!raw) return undefined;
  const value = Number(raw);
  return isTextAlignment(value) ? value : undefined;
}

interface AlignmentSource {
  textAlignment?: number;
  archiAttrs?: Record<string, string>;
}

export function effectiveTextAlignment(source: AlignmentSource, fallback: TextAlignment): TextAlignment {
  if (isTextAlignment(source.textAlignment)) return source.textAlignment;
  return parseTextAlignment(source.archiAttrs?.textAlignment) ?? fallback;
}

export function alignmentAnchor(
  alignment: TextAlignment,
  width: number,
  padding = 10,
): { x: number; anchor: 'start' | 'middle' | 'end' } {
  if (alignment === 1) return { x: padding, anchor: 'start' };
  if (alignment === 4) return { x: width - padding, anchor: 'end' };
  return { x: width / 2, anchor: 'middle' };
}

export const VERTICAL_TEXT_ALIGNMENTS: { value: VerticalTextAlignment; label: string }[] = [
  { value: 'top', label: 'Сверху' },
  { value: 'middle', label: 'По центру' },
  { value: 'bottom', label: 'Снизу' },
];

export function isVerticalTextAlignment(value: unknown): value is VerticalTextAlignment {
  return value === 'top' || value === 'middle' || value === 'bottom';
}

interface VerticalAlignmentSource {
  verticalTextAlignment?: string;
  kind?: string;
}

export function effectiveVerticalTextAlignment(
  source: VerticalAlignmentSource,
  fallback: VerticalTextAlignment,
): VerticalTextAlignment {
  if (isVerticalTextAlignment(source.verticalTextAlignment)) return source.verticalTextAlignment;
  return fallback;
}

/** Default vertical label alignment preserved from the previous rendering. */
export function defaultVerticalTextAlignment(kind: string | undefined): VerticalTextAlignment {
  return kind === 'note' || kind === 'sticky' || kind === 'group' ? 'top' : 'middle';
}

/**
 * Computes the baseline y of the first line for a label block.
 * The middle case keeps the previous visual center for backward compatibility.
 */
export function verticalTextY(
  height: number,
  lineCount: number,
  lineHeight: number,
  fontSize: number,
  alignment: VerticalTextAlignment,
): number {
  const lines = Math.max(1, lineCount);
  if (alignment === 'top') return 8 + fontSize;
  if (alignment === 'bottom') return height - 8 - (lines - 1) * lineHeight;
  return height / 2 - ((lines - 1) * lineHeight) / 2 + 4;
}
