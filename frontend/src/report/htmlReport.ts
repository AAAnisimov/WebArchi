import { LAYERS, LAYER_BY_ID, elementTypeDef, relationshipTypeDef } from '../model/archimate';
import {
  c4Header,
  c4RelationshipLabel,
  c4TypeDef,
  effectiveC4Technology,
  effectiveC4Type,
} from '../model/c4';
import { edgePoints, polylineMidpoint, wrapText, type Rect } from '../model/diagramGeometry';
import { effectiveFont } from '../model/font';
import {
  alignmentAnchor,
  defaultVerticalTextAlignment,
  effectiveTextAlignment,
  effectiveVerticalTextAlignment,
  verticalTextY,
} from '../model/alignment';
import type { ArchiRelationship, DiagramNode, DiagramView, ModelState, Point } from '../model/state';
import { getViewpoint } from '../model/viewpoints';
import { validateModel } from '../model/modelValidation';
import { renderMarkdown } from './markdown';

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function escapeAttr(value: unknown): string {
  return esc(value).replace(/\n/g, ' ');
}

function propertiesHtml(properties: { key: string; value: string }[] | undefined): string {
  if (!properties || properties.length === 0) return '—';
  return properties
    .map((property) => `<span class="prop"><b>${esc(property.key)}</b>: ${esc(property.value)}</span>`)
    .join('<br>');
}

function folderName(model: ModelState, folderId: string | undefined): string {
  if (!folderId) return '';
  const folder = model.folders[folderId];
  return folder ? folder.name : '';
}

function wrapLines(text: string, width: number, fontSize: number, bold: boolean): string[] {
  const approxChar = fontSize * (bold ? 0.58 : 0.53);
  return wrapText(text, Math.max(6, Math.floor(width / approxChar)));
}

function textBlock(
  lines: string[],
  x: number,
  startY: number,
  lineHeight: number,
  anchor: 'start' | 'middle' | 'end',
  attrs: string,
): string {
  const spans = lines
    .map((line, index) => `<tspan x="${x}" dy="${index === 0 ? 0 : lineHeight}">${esc(line)}</tspan>`)
    .join('');
  return `<text x="${x}" y="${startY}" text-anchor="${anchor}" ${attrs}>${spans}</text>`;
}

function fontAttrs(font: { size: number; bold: boolean; italic: boolean; family?: string }, color: string): string {
  return `font-size="${font.size}" font-weight="${font.bold ? 700 : 400}" font-style="${
    font.italic ? 'italic' : 'normal'
  }"${font.family ? ` font-family="${escapeAttr(font.family)}"` : ''} fill="${escapeAttr(color)}"`;
}

function fillOpacity(node: DiagramNode, fallback?: number): number | undefined {
  if (node.alpha != null) return Math.max(0, Math.min(1, node.alpha / 255));
  return fallback;
}

function markerUrl(prefix: string, kind: string): string | null {
  switch (kind) {
    case 'arrow':
      return `url(#${prefix}-arrow)`;
    case 'open':
      return `url(#${prefix}-open)`;
    case 'triangle':
      return `url(#${prefix}-triangle)`;
    case 'diamond-hollow':
      return `url(#${prefix}-diamond-hollow)`;
    case 'diamond-filled':
      return `url(#${prefix}-diamond-filled)`;
    default:
      return null;
  }
}

function markerDefs(prefix: string): string {
  const marker = (id: string, inner: string, viewBox = '0 0 10 10', refX = 9, refY = 5, width = 7, height = 7) =>
    `<marker id="${prefix}-${id}" viewBox="${viewBox}" refX="${refX}" refY="${refY}" markerWidth="${width}" markerHeight="${height}" orient="auto-start-reverse">${inner}</marker>`;
  return `<defs>
    ${marker('arrow', '<path d="M0 0 L10 5 L0 10 z" fill="#3f4756"/>')}
    ${marker('open', '<path d="M0 0 L10 5 L0 10" fill="none" stroke="#3f4756" stroke-width="1.6"/>', '0 0 10 10', 9, 5, 8, 8)}
    ${marker('triangle', '<path d="M0 0 L10 5 L0 10 z" fill="#ffffff" stroke="#3f4756" stroke-width="1.2"/>', '0 0 10 10', 9, 5, 9, 9)}
    ${marker('diamond-hollow', '<path d="M0 5 L5.5 0 L11 5 L5.5 10 z" fill="#ffffff" stroke="#3f4756" stroke-width="1.2"/>', '0 0 12 10', 11, 5, 10, 9)}
    ${marker('diamond-filled', '<path d="M0 5 L5.5 0 L11 5 L5.5 10 z" fill="#3f4756" stroke="#3f4756" stroke-width="1.2"/>', '0 0 12 10', 11, 5, 10, 9)}
  </defs>`;
}

function renderNode(node: DiagramNode, model: ModelState, c4View = false): string {
  const kind = node.kind ?? 'element';
  const verticalAlignment = effectiveVerticalTextAlignment(node, defaultVerticalTextAlignment(kind));
  const transform = `translate(${node.x} ${node.y})`;
  const strokeWidth = node.lineWidth != null ? Math.max(1, node.lineWidth) : 1.4;
  const opacity = fillOpacity(node);

  if (kind === 'group') {
    const font = effectiveFont(node, 12, true);
    const align = alignmentAnchor(effectiveTextAlignment(node, 1), node.w, 10);
    return `<g transform="${transform}">
      <rect width="${node.w}" height="${node.h}" rx="10" fill="${escapeAttr(node.fillColor ?? '#eef1f5')}" fill-opacity="${opacity ?? 0.55}" stroke="${escapeAttr(node.lineColor ?? '#9aa3ae')}" stroke-width="${strokeWidth}"/>
      <text x="${align.x}" y="${verticalTextY(node.h, 1, 0, font.size, verticalAlignment)}" text-anchor="${align.anchor}" ${fontAttrs(font, node.fontColor ?? '#4b5563')}>${esc(node.name || 'Группа')}</text>
    </g>`;
  }

  if (kind === 'note' || kind === 'sticky') {
    const font = effectiveFont(node, 12);
    const align = alignmentAnchor(effectiveTextAlignment(node, 1), node.w, 10);
    const lines = wrapLines(node.text ?? '', node.w - 20, font.size, font.bold);
    const lineHeight = Math.round(font.size * 1.25);
    const fold = Math.min(14, node.w / 3, node.h / 3);
    const fill = node.fillColor ?? (kind === 'sticky' ? '#FFF9C4' : '#FFFDE7');
    const lineColor = node.lineColor ?? '#C9B458';
    const attrs = fontAttrs(font, node.fontColor ?? '#3f3f3f');
    return `<g transform="${transform}">
      <rect width="${node.w}" height="${node.h}" rx="4" fill="${escapeAttr(fill)}" ${opacity != null ? `fill-opacity="${opacity}"` : ''} stroke="${escapeAttr(lineColor)}" stroke-width="${strokeWidth}"/>
      <path d="M ${node.w - fold} 0 L ${node.w} ${fold} L ${node.w - fold} ${fold} Z" fill="#f0e6b8" stroke="${escapeAttr(lineColor)}" stroke-width="1"/>
      ${textBlock(lines, align.x, verticalTextY(node.h, lines.length, lineHeight, font.size, verticalAlignment), lineHeight, align.anchor, attrs)}
    </g>`;
  }

  if (kind === 'sketchActor') {
    const font = effectiveFont(node, 13, true);
    const align = alignmentAnchor(effectiveTextAlignment(node, 2), node.w, 10);
    const lines = wrapLines(node.name || 'Персонаж', node.w - 12, font.size, font.bold);
    const lineHeight = Math.round(font.size * 1.1);
    const startY = verticalTextY(node.h, lines.length, lineHeight, font.size, verticalAlignment);
    const attrs = fontAttrs(font, node.fontColor ?? '#5a4b1a');
    return `<g transform="${transform}">
      <rect width="${node.w}" height="${node.h}" rx="8" fill="${escapeAttr(node.fillColor ?? '#FFF3C4')}" ${opacity != null ? `fill-opacity="${opacity}"` : ''} stroke="${escapeAttr(node.lineColor ?? '#B59B4B')}" stroke-width="${strokeWidth}"/>
      <circle cx="${node.w - 18}" cy="15" r="4.5" fill="none" stroke="#B59B4B" stroke-width="1.5"/>
      <path d="M ${node.w - 27} 27 Q ${node.w - 18} 17 ${node.w - 9} 27" fill="none" stroke="#B59B4B" stroke-width="1.5" stroke-linecap="round"/>
      ${textBlock(lines, align.x, startY, lineHeight, align.anchor, attrs)}
    </g>`;
  }

  if (kind === 'image') {
    const image = node.imagePath ? model.images?.[node.imagePath] : undefined;
    if (image) {
      return `<g transform="${transform}">
        <image href="${escapeAttr(image.dataUrl)}" x="0" y="0" width="${node.w}" height="${node.h}" preserveAspectRatio="xMidYMid meet"/>
      </g>`;
    }
    return `<g transform="${transform}">
      <rect width="${node.w}" height="${node.h}" fill="#f3f4f6" stroke="#9aa3ae" stroke-width="1" stroke-dasharray="4 4"/>
      <text x="${node.w / 2}" y="${node.h / 2 + 4}" text-anchor="middle" font-size="12" fill="#6b7280">Изображение недоступно</text>
    </g>`;
  }

  if (kind === 'reference') {
    const font = effectiveFont(node, 12, true);
    const align = alignmentAnchor(effectiveTextAlignment(node, 2), node.w, 10);
    const targetName = node.referencedViewId ? model.views[node.referencedViewId]?.name : undefined;
    const referenceGap = 16;
    const referenceFirstY =
      verticalAlignment === 'top'
        ? 8 + font.size
        : verticalAlignment === 'bottom'
          ? node.h - 8 - referenceGap
          : node.h / 2 - 2;
    return `<g transform="${transform}">
      <rect width="${node.w}" height="${node.h}" rx="8" fill="${escapeAttr(node.fillColor ?? '#f3f4f6')}" ${opacity != null ? `fill-opacity="${opacity}"` : ''} stroke="${escapeAttr(node.lineColor ?? '#6b7280')}" stroke-width="${strokeWidth}" stroke-dasharray="5 4"/>
      <text x="${align.x}" y="${referenceFirstY}" text-anchor="${align.anchor}" ${fontAttrs(font, node.fontColor ?? '#374151')}>${esc(targetName ?? 'Диаграмма не найдена')}</text>
      <text x="${align.x}" y="${referenceFirstY + referenceGap}" text-anchor="${align.anchor}" font-size="9.5"${font.family ? ` font-family="${escapeAttr(font.family)}"` : ''} fill="#6b7280">ссылка на диаграмму</text>
    </g>`;
  }

  const element = node.elementId ? model.elements[node.elementId] : undefined;
  if (c4View) {
    const c4Type = effectiveC4Type(node, element);
    const c4Def = c4TypeDef(c4Type);
    const technology = effectiveC4Technology(node, element);
    const font = effectiveFont(node, 13, true);
    const align = alignmentAnchor(effectiveTextAlignment(node, 2), node.w, 12);
    const label = element?.name ?? 'Элемент удалён';
    const lines = wrapLines(label, node.w - 20, font.size, font.bold);
    const lineHeight = Math.round(font.size * 1.15);
    const maxNameLines = Math.max(1, Math.floor((node.h - 34) / lineHeight));
    const visibleLines = lines.slice(0, maxNameLines);
    const headerFontSize = 9.5;
    const headerText = c4Header(c4Def.label, technology);
    const maxHeaderChars = Math.max(8, Math.floor((node.w - 16) / (headerFontSize * 0.56)));
    const shownHeader =
      headerText.length > maxHeaderChars ? `${headerText.slice(0, maxHeaderChars - 1)}…` : headerText;
    const textColor = node.fontColor ?? c4Def.text;
    return `<g transform="${transform}">
      <title>${esc(element ? `${c4Def.label}: ${element.name}` : `C4: ${c4Def.label}`)}</title>
      <rect width="${node.w}" height="${node.h}" rx="${c4Def.rx}" fill="${escapeAttr(node.fillColor ?? c4Def.fill)}" ${opacity != null ? `fill-opacity="${opacity}"` : ''} stroke="${escapeAttr(node.lineColor ?? c4Def.stroke)}" stroke-width="${strokeWidth}"/>
      <text x="${align.x}" y="17" text-anchor="${align.anchor}" font-size="${headerFontSize}" font-weight="600" fill="${escapeAttr(textColor)}" fill-opacity="0.85">${esc(shownHeader)}</text>
      ${textBlock(visibleLines, align.x, 34, lineHeight, align.anchor, fontAttrs(font, textColor))}
    </g>`;
  }
  const def = elementTypeDef(element?.type);
  const layer = LAYER_BY_ID[def.layer];
  const font = effectiveFont(node, 13, true);
  const align = alignmentAnchor(effectiveTextAlignment(node, 2), node.w, 12);
  const label = element?.name ?? 'Элемент удалён';
  const lines = wrapLines(label, node.w - 20, font.size, font.bold);
  const lineHeight = Math.round(font.size * 1.15);
  const startY = verticalTextY(node.h, lines.length, lineHeight, font.size, verticalAlignment);
  const attrs = fontAttrs(font, node.fontColor ?? layer.text);
  return `<g transform="${transform}">
    <title>${esc(def.label)}</title>
    <rect width="${node.w}" height="${node.h}" rx="8" fill="${escapeAttr(node.fillColor ?? layer.fill)}" ${opacity != null ? `fill-opacity="${opacity}"` : ''} stroke="${escapeAttr(node.lineColor ?? layer.stroke)}" stroke-width="${strokeWidth}"/>
    <circle cx="${node.w - 16}" cy="16" r="4" fill="${escapeAttr(layer.stroke)}"/>
    ${textBlock(lines, align.x, startY, lineHeight, align.anchor, attrs)}
  </g>`;
}

function renderEdges(
  view: DiagramView,
  model: ModelState,
  nodeRects: Map<string, Rect>,
  markerPrefix: string,
): { deflection: string; label: string } {
  const edges = Object.values(view.edges ?? {});
  const defs: string[] = [];
  const labels: string[] = [];
  for (const edge of edges) {
    const relationship = edge.relationshipId ? model.relationships[edge.relationshipId] : undefined;
    const source = edge.sourceNodeId ? nodeRects.get(edge.sourceNodeId) : undefined;
    const target = edge.targetNodeId ? nodeRects.get(edge.targetNodeId) : undefined;
    const points: Point[] = edgePoints(edge, source, target);
    if (points.length < 2) continue;
    const mid = polylineMidpoint(points);
    const d = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ');
    const typeDef = relationshipTypeDef(relationship?.type);
    const c4 = view.kind === 'c4';
    const startMarker = c4 ? null : markerUrl(markerPrefix, typeDef.startMarker);
    const endMarker = c4 ? markerUrl(markerPrefix, 'arrow') : markerUrl(markerPrefix, typeDef.endMarker);
    const name = c4 ? c4RelationshipLabel(relationship) : relationship?.name ?? '';
    defs.push(
      `<path d="${d}" fill="none" stroke="${escapeAttr(edge.lineColor ?? (c4 ? '#6b7280' : '#3f4756'))}" stroke-width="${edge.lineWidth != null ? Math.max(1, edge.lineWidth) : 1.6}"${!c4 && typeDef.dashed ? ' stroke-dasharray="6 4"' : ''}${startMarker ? ` marker-start="${startMarker}"` : ''}${endMarker ? ` marker-end="${endMarker}"` : ''}/>`,
    );
    if (name) {
      const font = effectiveFont(edge, c4 ? 10.5 : 11);
      const alignment = effectiveTextAlignment(edge, 2);
      const anchor = alignment === 1 ? 'start' : alignment === 4 ? 'end' : 'middle';
      labels.push(
        `<text x="${mid.x}" y="${mid.y - 6}" text-anchor="${anchor}" ${fontAttrs(font, edge.fontColor ?? '#263041')} paint-order="stroke" stroke="#ffffff" stroke-width="4">${esc(name)}</text>`,
      );
    }
  }
  return { deflection: defs.join('\n'), label: labels.join('\n') };
}

function renderViewSvg(view: DiagramView, model: ModelState, index: number): string {
  const nodes = Object.values(view.nodes ?? {});
  const edges = Object.values(view.edges ?? {});
  const markerPrefix = `rp${index}`;
  if (nodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 140" width="520" height="140" font-family="Inter, 'Segoe UI', Roboto, Arial, sans-serif" role="img" aria-label="${escapeAttr(view.name)}">
      <rect width="520" height="140" fill="#ffffff"/>
      <text x="260" y="75" text-anchor="middle" font-size="14" fill="#6b7280">Диаграмма пуста</text>
    </svg>`;
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const nodeRects = new Map<string, Rect>();
  for (const node of nodes) {
    nodeRects.set(node.id, { x: node.x, y: node.y, w: node.w, h: node.h });
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + node.w);
    maxY = Math.max(maxY, node.y + node.h);
  }
  for (const edge of edges) {
    for (const point of [edge.sourcePoint, edge.targetPoint, ...(edge.bendpoints ?? [])]) {
      if (!point) continue;
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  const padding = 40;
  const width = Math.max(1, Math.ceil(maxX - minX + padding * 2));
  const height = Math.max(1, Math.ceil(maxY - minY + padding * 2));
  const groups = nodes.filter((node) => (node.kind ?? 'element') === 'group');
  const others = nodes.filter((node) => (node.kind ?? 'element') !== 'group');
  const edgeSvg = renderEdges(view, model, nodeRects, markerPrefix);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - padding} ${minY - padding} ${width} ${height}" width="${width}" height="${height}" font-family="Inter, 'Segoe UI', Roboto, Arial, sans-serif" role="img" aria-label="${escapeAttr(view.name)}">
    ${markerDefs(markerPrefix)}
    <rect x="${minX - padding}" y="${minY - padding}" width="${width}" height="${height}" fill="#ffffff"/>
    ${groups.map((node) => renderNode(node, model, view.kind === 'c4')).join('\n')}
    ${edgeSvg.deflection}
    ${others.map((node) => renderNode(node, model, view.kind === 'c4')).join('\n')}
    ${edgeSvg.label}
  </svg>`;
}

function elementRowsByLayer(model: ModelState): string {
  const elements = Object.values(model.elements);
  const sections = LAYERS.map((layer) => {
    const list = elements
      .filter((element) => elementTypeDef(element.type).layer === layer.id)
      .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    if (list.length === 0) return '';
    const rows = list
      .map((element) => {
        const def = elementTypeDef(element.type);
        const folder = folderName(model, element.folderId);
        return `<tr>
          <td><b>${esc(element.name)}</b>${folder ? `<div class="muted">${esc(folder)}</div>` : ''}</td>
          <td>${esc(def.label)}</td>
          <td>${element.documentation ? `<div class="doc">${renderMarkdown(element.documentation)}</div>` : '—'}</td>
          <td>${propertiesHtml(element.properties)}</td>
        </tr>`;
      })
      .join('');
    return `<section class="layer-section">
      <h3><span class="layer-dot" style="background:${layer.stroke}"></span>${esc(layer.label)} <span class="muted">(${list.length})</span></h3>
      <table>
        <thead><tr><th>Название</th><th>Тип</th><th>Документация</th><th>Свойства</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </section>`;
  }).join('');
  return sections || '<p class="muted">Элементов нет.</p>';
}

function relationshipRows(model: ModelState): string {
  const relationships = Object.values(model.relationships).sort((a, b) => {
    const sourceA = model.elements[a.sourceId]?.name ?? '';
    const sourceB = model.elements[b.sourceId]?.name ?? '';
    return sourceA.localeCompare(sourceB, 'ru') || a.name.localeCompare(b.name, 'ru');
  });
  if (relationships.length === 0) return '<p class="muted">Связей нет.</p>';
  const rows = relationships
    .map((relationship: ArchiRelationship) => {
      const source = model.elements[relationship.sourceId];
      const target = model.elements[relationship.targetId];
      const def = relationshipTypeDef(relationship.type);
      return `<tr>
        <td>${esc(source?.name ?? '—')}</td>
        <td>${esc(def.label)}${relationship.name ? `<div class="rel-name">${esc(relationship.name)}</div>` : ''}</td>
        <td>${esc(target?.name ?? '—')}</td>
        <td>${relationship.documentation ? `<div class="doc">${renderMarkdown(relationship.documentation)}</div>` : '—'}</td>
        <td>${propertiesHtml(relationship.properties)}</td>
      </tr>`;
    })
    .join('');
  return `<table>
    <thead><tr><th>Источник</th><th>Связь</th><th>Цель</th><th>Документация</th><th>Свойства</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function diagramCards(model: ModelState): string {
  const views = Object.values(model.views).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  if (views.length === 0) return '<p class="muted">Диаграмм нет.</p>';
  return views
    .map((view, index) => {
      const folder = folderName(model, view.folderId);
      const viewpoint = view.viewpoint ? getViewpoint(view.viewpoint)?.name ?? view.viewpoint : '';
      const meta = [
        view.kind === 'sketch' ? 'Sketch-диаграмма' : view.kind === 'c4' ? 'C4-представление' : 'Диаграмма ArchiMate',
        folder ? `Папка: ${folder}` : '',
        viewpoint ? `Точка зрения: ${viewpoint}` : '',
        `${Object.keys(view.nodes ?? {}).length} объектов, ${Object.keys(view.edges ?? {}).length} связей`,
      ].filter(Boolean);
      return `<section class="diagram-card">
        <h3>${esc(view.name)}</h3>
        <div class="muted small">${esc(meta.join(' · '))}</div>
        ${view.documentation ? `<div class="doc">${renderMarkdown(view.documentation)}</div>` : ''}
        ${view.properties && view.properties.length > 0 ? `<div class="props">${propertiesHtml(view.properties)}</div>` : ''}
        <div class="diagram-art">${renderViewSvg(view, model, index)}</div>
      </section>`;
    })
    .join('');
}

export function generateHtmlReport(model: ModelState, projectName: string): string {
  const title = model.meta.name || projectName || 'Модель';
  const generatedAt = new Date().toLocaleString('ru-RU');
  const elements = Object.values(model.elements);
  const relationships = Object.values(model.relationships);
  const views = Object.values(model.views);
  const modelProperties =
    model.meta.properties && model.meta.properties.length > 0
      ? `<div class="props">${propertiesHtml(model.meta.properties)}</div>`
      : '';
  const validationIssues = validateModel(model);
  const validationHtml =
    validationIssues.length === 0
      ? '<p class="muted">Проблем не найдено.</p>'
      : `<div class="issue-list">${validationIssues
          .map(
            (issue) =>
              `<div class="issue-row issue-${issue.severity}"><span class="issue-sev">${
                issue.severity === 'error' ? 'Ошибка' : 'Предупреждение'
              }</span><span>${esc(issue.message)}</span></div>`,
          )
          .join('')}</div>`;
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — отчёт WebArchi</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 24px 64px; font-family: Inter, 'Segoe UI', Roboto, Arial, sans-serif; color: #1f2937; background: #f7f9fc; line-height: 1.5; }
  main { max-width: 1100px; margin: 0 auto; }
  header.report-header { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 14px; padding: 24px 28px; margin-bottom: 24px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06); }
  h1 { margin: 0 0 6px; font-size: 28px; }
  h2 { margin: 32px 0 12px; font-size: 21px; border-bottom: 2px solid #e5e7eb; padding-bottom: 6px; }
  h3 { margin: 18px 0 8px; font-size: 16px; }
  .muted { color: #6b7280; }
  .small { font-size: 12px; }
  .meta { display: flex; flex-wrap: wrap; gap: 8px 20px; margin-top: 10px; font-size: 13px; color: #4b5563; }
  .meta b { color: #111827; }
  .props { font-size: 12px; color: #4b5563; margin: 8px 0; }
  .prop b { color: #111827; }
  table { width: 100%; border-collapse: collapse; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px; overflow: hidden; font-size: 13px; margin-bottom: 18px; }
  th, td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid #eef1f5; word-break: break-word; }
  th { background: #f3f6fb; font-size: 12px; color: #374151; }
  tr:last-child td { border-bottom: none; }
  .layer-dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
  .rel-name { color: #4b5563; font-size: 12px; }
  .diagram-card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; padding: 16px 18px; margin-bottom: 18px; break-inside: avoid; box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04); }
  .diagram-card h3 { margin-top: 0; }
  .diagram-art { margin-top: 10px; overflow: auto; border: 1px solid #eef1f5; border-radius: 8px; background: #ffffff; padding: 8px; }
  .diagram-art svg { display: block; max-width: 100%; height: auto; margin: 0 auto; }
  .empty { color: #6b7280; font-size: 13px; }
  .doc p { margin: 3px 0; }
  .doc ul, .doc ol { margin: 3px 0 3px 18px; padding: 0; }
  .doc blockquote { margin: 4px 0; padding-left: 10px; border-left: 3px solid #e5e7eb; color: #4b5563; }
  .doc code { background: #f3f4f6; padding: 1px 4px; border-radius: 4px; font-size: 12px; }
  .doc pre { background: #f3f4f6; padding: 8px 10px; border-radius: 6px; overflow: auto; }
  .doc pre code { background: none; padding: 0; }
  .issue-list { display: flex; flex-direction: column; gap: 6px; margin-bottom: 18px; }
  .issue-row { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; border: 1px solid #e5e7eb; border-radius: 8px; background: #ffffff; font-size: 13px; }
  .issue-sev { flex: none; font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 999px; }
  .issue-error .issue-sev { background: #fde8e8; color: #9b1c1c; }
  .issue-warning .issue-sev { background: #fff4d6; color: #8a5a00; }
  footer { margin-top: 32px; color: #6b7280; font-size: 12px; text-align: center; }
  @media print {
    body { background: #ffffff; padding: 0; }
    header.report-header, .diagram-card, table { box-shadow: none; }
    h2 { break-after: avoid; }
  }
</style>
</head>
<body>
<main>
  <header class="report-header">
    <h1>${esc(title)}</h1>
    <div class="muted">Отчёт по модели ArchiMate · проект «${esc(projectName)}»</div>
    ${model.meta.documentation ? `<div class="doc">${renderMarkdown(model.meta.documentation)}</div>` : ''}
    ${modelProperties}
    <div class="meta">
      <span><b>Элементов:</b> ${elements.length}</span>
      <span><b>Связей:</b> ${relationships.length}</span>
      <span><b>Диаграмм:</b> ${views.length}</span>
      <span><b>Сформирован:</b> ${esc(generatedAt)}</span>
    </div>
  </header>

  <h2>Элементы модели</h2>
  ${elementRowsByLayer(model)}

  <h2>Связи</h2>
  ${relationshipRows(model)}

  <h2>Проверка модели</h2>
  ${validationHtml}

  <h2>Диаграммы</h2>
  ${diagramCards(model)}

  <footer>Сформировано WebArchi</footer>
</main>
</body>
</html>`;
}

export function downloadHtmlReport(model: ModelState, projectName: string): void {
  const html = generateHtmlReport(model, projectName);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const base = (projectName || model.meta.name || 'report').trim().replace(/[\\/:*?"<>|\r\n]+/g, '_');
  link.href = url;
  link.download = `${base || 'report'}.html`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Opens the report in a new window and triggers the browser print dialog (Save as PDF). */
export function openPrintableReport(model: ModelState, projectName: string): void {
  const html = generateHtmlReport(model, projectName);
  const popup = window.open('', '_blank');
  if (!popup) {
    throw new Error('Не удалось открыть окно печати — разрешите всплывающие окна для сайта');
  }
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  window.setTimeout(() => {
    try {
      popup.print();
    } catch {
      // printing can be blocked by the browser; the report stays open for manual print
    }
  }, 600);
}
