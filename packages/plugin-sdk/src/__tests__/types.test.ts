import type { PluginManifest, VisualContext, VisualInstance, VisualPlugin } from '../index';

type AssertExtends<T extends U, U> = T;

type _CheckPlugin = AssertExtends<
  VisualPlugin,
  { mount: (el: HTMLElement, ctx: VisualContext) => VisualInstance }
>;

type _CheckManifest = AssertExtends<
  PluginManifest,
  { id: string; name: string; version: string; api_version: '1' }
>;

export const sdkTypeAssertionsPassed = true;
