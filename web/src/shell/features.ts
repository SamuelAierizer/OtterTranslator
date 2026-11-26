/**
 * The app is made of features: self-contained areas with their own pages. A folder in `features/`
 * whose index.ts has a `feature` is one; nothing else has to know about it.
 */
import type { Component } from 'vue';
import type { RouteRecordRaw } from 'vue-router';

export interface FeatureNav {
  label: string;
  icon: Component;
  to: string;
  /** Place in the navigation, smallest first. */
  order: number;
}

export interface Feature {
  id: string;
  routes: RouteRecordRaw[];
  /** Without it the feature has no entry in the navigation. */
  nav?: FeatureNav;
  /** Open to people who are not signed in, and only to them. */
  public?: boolean;
}

export type NavEntry = FeatureNav & { id: string };

export const discoverFeatures = (): Feature[] =>
  Object.values(import.meta.glob<{ feature: Feature }>('../features/*/index.ts', { eager: true })).map((module) => module.feature);

export function collectFeatures(features: Feature[]): { nav: NavEntry[]; routes: RouteRecordRaw[] } {
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const { id, routes } of features) {
    if (ids.has(id)) throw new Error(`Two features are called "${id}"`);
    ids.add(id);
    for (const { path } of routes) {
      if (paths.has(path)) throw new Error(`Two features use the address ${path}`);
      paths.add(path);
    }
  }
  return {
    nav: features.flatMap(({ id, nav }) => (nav ? [{ id, ...nav }] : [])).sort((a, b) => a.order - b.order),
    routes: features.flatMap((feature) => feature.routes.map((route) => ({ ...route, meta: { ...route.meta, public: Boolean(feature.public), feature: feature.id } }) as RouteRecordRaw)),
  };
}
