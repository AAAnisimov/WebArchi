import type { IconKind } from '../model/archimate';

export function ArchiIcon({ kind, color }: { kind: IconKind; color: string }) {
  const common = {
    fill: 'none',
    stroke: color,
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  switch (kind) {
    case 'person':
      return (
        <g {...common}>
          <circle cx="12" cy="6" r="2.6" />
          <path d="M7 20c0-4.2 10-4.2 10 0" />
        </g>
      );
    case 'component':
      return (
        <g {...common}>
          <rect x="4" y="5" width="9" height="7" rx="1.5" />
          <rect x="11" y="12" width="9" height="7" rx="1.5" />
        </g>
      );
    case 'process':
      return (
        <g {...common}>
          <path d="M11 6H5v12h6" />
          <path d="M9 12h10m0 0-3-3m3 3-3 3" />
        </g>
      );
    case 'service':
      return (
        <g {...common}>
          <circle cx="12" cy="12" r="6.5" />
          <circle cx="12" cy="12" r="2" fill={color} />
        </g>
      );
    case 'event':
      return (
        <g {...common}>
          <path d="M12 3 21 12 12 21 3 12z" />
        </g>
      );
    case 'node':
      return (
        <g {...common}>
          <path d="M12 3 20 7v10l-8 4-8-4V7z" />
          <path d="M4 7l8 4 8-4M12 11v10" />
        </g>
      );
    case 'database':
      return (
        <g {...common}>
          <ellipse cx="12" cy="6" rx="7" ry="2.5" />
          <path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6" />
          <path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" />
        </g>
      );
    case 'hexagon':
      return (
        <g {...common}>
          <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
        </g>
      );
    case 'work':
      return (
        <g {...common}>
          <rect x="4" y="6" width="16" height="14" rx="2" />
          <path d="M8 3v5M16 3v5" />
        </g>
      );
    case 'group':
      return (
        <g {...common}>
          <rect x="4" y="5" width="16" height="14" rx="2" strokeDasharray="3 2" />
        </g>
      );
    case 'interface':
      return (
        <g {...common}>
          <circle cx="8" cy="12" r="4" />
          <path d="M12 12h8" />
        </g>
      );
    case 'artifact':
      return (
        <g {...common}>
          <path d="M6 3h8l4 4v14H6z" />
          <path d="M14 3v4h4" />
        </g>
      );
    case 'location':
      return (
        <g {...common}>
          <path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z" />
          <circle cx="12" cy="11" r="2.2" />
        </g>
      );
    case 'network':
      return (
        <g {...common}>
          <circle cx="6" cy="7" r="2" />
          <circle cx="18" cy="7" r="2" />
          <circle cx="12" cy="18" r="2" />
          <path d="M7.6 8.6 11 16m5.4-7.4L13 16M8 7h8" />
        </g>
      );
    case 'box':
    default:
      return (
        <g {...common}>
          <rect x="4" y="6" width="16" height="12" rx="1.5" />
        </g>
      );
  }
}
