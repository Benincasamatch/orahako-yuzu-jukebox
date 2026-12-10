import type { ComponentType, ReactNode } from 'react';
import type { ObservableSource } from '@orahako/sdk';

export type OverviewWidgetComponent = ComponentType<never>;
export interface OverviewWidgetSpec<Dict = unknown, I = unknown> {
  readonly id: string;
  readonly title?: string;
  readonly titleKey?: string;
  readonly icon: ComponentType<{ className?: string }>;
  readonly defaultVisible: boolean;
  readonly region: 'summary' | 'content';
  readonly order?: number;
  readonly dictionary?: Dict;
  readonly inject?: () => I;
}

export interface OverviewService {
  readonly registerWidget?: <Dict = unknown, I = unknown, P = never>(
    spec: OverviewWidgetSpec<Dict, I>,
    component: (props: P) => ReactNode,
  ) => () => void;
  readonly onRefresh?: (handler: () => Promise<void> | void) => () => void;
  readonly state?: ObservableSource<unknown>;
}

declare module '@orahako/sdk' {
  interface SlotMap {
    'shell.dock': { kind: 'list'; owner: Record<string, never> };
    'shell.header.actions': { kind: 'list'; owner: Record<string, never> };
    'shell.overlay': { kind: 'list'; owner: Record<string, never> };
  }
  interface OrahakoServiceMap {
    overview: OverviewService;
  }
}
