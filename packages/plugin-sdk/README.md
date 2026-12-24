# @aicser/plugin-sdk

TypeScript contracts (`VisualContext`, `VisualInstance`, `VisualPlugin`, `PluginManifest`) and `tsup` build helpers (`defineVisualBuildConfig`) for Aicser Plug-ins.

## Usage

```ts
import type { VisualContext, VisualInstance, VisualPlugin } from '@aicser/plugin-sdk';

const plugin: VisualPlugin = {
  mount(el: HTMLElement, ctx: VisualContext): VisualInstance {
    const chart = ctx.echarts.init(el);
    // ...
    return {
      update(nextCtx) { /* ... */ },
      destroy() { chart.dispose(); },
    };
  },
};

export default plugin;
```

## Build

```bash
npm run build
npm run typecheck
```
