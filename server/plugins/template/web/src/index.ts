import type { VisualContext, VisualInstance, VisualPlugin } from '@aicser/plugin-sdk';

const plugin: VisualPlugin = {
  mount(el: HTMLElement, ctx: VisualContext): VisualInstance {
    const chart = ctx.echarts.init(el, undefined, { renderer: 'canvas' });

    function render(currentCtx: VisualContext) {
      const palette = currentCtx.theme?.palette ?? ['#2563eb'];
      chart.setOption({
        backgroundColor: 'transparent',
        color: palette,
        series: [],
      });
      chart.resize();
    }

    render(ctx);

    return {
      update(nextCtx: VisualContext) {
        render(nextCtx);
      },
      destroy() {
        chart.dispose();
      },
    };
  },
};

export default plugin;
