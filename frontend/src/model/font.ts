export interface EffectiveFont {
  size: number;
  bold: boolean;
  italic: boolean;
  family?: string;
}

export const FONT_FAMILIES = [
  'Inter',
  'Arial',
  'Segoe UI',
  'Helvetica',
  'Roboto',
  'Times New Roman',
  'Georgia',
  'Courier New',
  'Verdana',
  'Tahoma',
];

interface FontSource {
  fontSize?: number;
  fontBold?: boolean;
  fontItalic?: boolean;
  fontFamily?: string;
  archiAttrs?: Record<string, string>;
}

/**
 * Parses an Archi/SWT "font" attribute. Common format (both GTK and Windows serializers):
 * "1|Family|Size|Style|PLATFORM|1|...", where style bits are 1 = bold, 2 = italic.
 */
export function parseArchiFont(raw?: string): {
  size?: number;
  bold?: boolean;
  italic?: boolean;
  family?: string;
} {
  if (!raw) return {};
  const parts = raw.split('|');
  if (parts.length < 4) return {};
  const sizeValue = Number(parts[2]);
  const styleValue = Number(parts[3]);
  const family = parts[1]?.trim();
  return {
    size:
      Number.isFinite(sizeValue) && sizeValue > 0
        ? Math.max(6, Math.min(96, Math.round(sizeValue)))
        : undefined,
    bold: Number.isFinite(styleValue) ? (styleValue & 1) !== 0 : undefined,
    italic: Number.isFinite(styleValue) ? (styleValue & 2) !== 0 : undefined,
    family: family || undefined,
  };
}

export function effectiveFont(source: FontSource, defaultSize: number, defaultBold = false): EffectiveFont {
  const raw = parseArchiFont(source.archiAttrs?.font);
  return {
    size: source.fontSize ?? raw.size ?? defaultSize,
    bold: source.fontBold ?? raw.bold ?? defaultBold,
    italic: source.fontItalic ?? raw.italic ?? false,
    family: source.fontFamily ?? raw.family,
  };
}
