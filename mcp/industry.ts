// Industrial tools of Neural Link. Filled in with the industry module of NEXORA 0.6.
import type { z as Z } from 'zod';
import type { Sde } from '../src/core/sde';
import type { Settings } from '../src/core/settings';
import type { Hub } from '../src/core/types';
import type { Market } from './market';

export interface IndustryDeps {
  tool: <S extends Record<string, Z.ZodType>>(name: string, description: string, shape: S, run: (a: Z.infer<Z.ZodObject<S>>) => Promise<unknown> | unknown, web?: boolean) => void;
  z: typeof Z;
  sde: Sde;
  market: Market;
  hubOf: (name?: string) => Hub;
  settings: () => Settings;
  marketMeta: (hub: Hub, extra?: Record<string, unknown>) => Record<string, unknown>;
  now: () => number;
  iso: (t: number | null | undefined) => string | null;
  Problem: new (message: string) => Error;
}

export function registerIndustry(_d: IndustryDeps): void {
  // Nothing yet.
}
