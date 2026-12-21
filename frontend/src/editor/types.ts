export interface Viewport {
  x: number;
  y: number;
  k: number;
}

import type { AnchorSide } from '../model/state';

export interface ConnectionRequest {
  viewId: string;
  sourceNodeId: string;
  targetNodeId: string;
  sourceAnchor?: AnchorSide;
  targetAnchor?: AnchorSide;
}

export interface Size {
  w: number;
  h: number;
}

export interface TreeSelection {
  kind: 'element' | 'relationship' | 'view' | 'folder';
  id: string;
}
