/**
 * Aicser Heatmap Visual Plug-in — Visual API v1 (`mount(el, ctx) -> { update, destroy }`).
 * Uses `ctx.echarts` provided by the host (`echartsHost.ts`).
 */
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function buildHeatmapData(ctx) {
    const raw = (ctx.data?.raw ?? {});
    const rows = Array.isArray(ctx.data?.rows) ? ctx.data.rows : [];
    const cols = Array.isArray(ctx.data?.columns) ? ctx.data.columns : [];
    const options = ctx.options ?? {};
    if (Array.isArray(raw.heatmap) && raw.heatmap.length > 0) {
        const xLabels = raw.x?.length && typeof raw.x[0] === 'string'
            ? raw.x.map(String)
            : Array.from(new Set(raw.heatmap.map((cell) => String(cell[0]))));
        const yLabels = raw.y?.length && typeof raw.y[0] === 'string'
            ? raw.y.map(String)
            : Array.from(new Set(raw.heatmap.map((cell) => String(cell[1]))));
        const points = raw.heatmap.map(([x, y, val]) => [
            xLabels.indexOf(String(x)),
            yLabels.indexOf(String(y)),
            Number(val) || 0,
        ]);
        return { xLabels, yLabels, points };
    }
    const xField = options.x || cols[0]?.name || 'x';
    const yField = options.groupField || cols[1]?.name || 'group';
    const valField = options.valueField || cols[2]?.name || 'value';
    if (Array.isArray(raw.x) && Array.isArray(raw.group_field) && raw.group_field.length > 0) {
        const xLabels = Array.from(new Set(raw.x.map(String)));
        const yLabels = Array.from(new Set(raw.group_field.map(String)));
        const points = raw.x.map((x, i) => [
            xLabels.indexOf(String(x)),
            yLabels.indexOf(String(raw.group_field?.[i])),
            Number(raw.y?.[i] ?? 0) || 0,
        ]);
        return { xLabels, yLabels, points };
    }
    const xLabels = Array.from(new Set(rows.map((r) => String(r?.[xField] ?? ''))));
    const yLabels = Array.from(new Set(rows.map((r) => String(r?.[yField] ?? ''))));
    const points = rows.map((r) => [
        xLabels.indexOf(String(r?.[xField] ?? '')),
        yLabels.indexOf(String(r?.[yField] ?? '')),
        Number(r?.[valField] ?? 0) || 0,
    ]);
    return { xLabels, yLabels, points };
}
const plugin = {
    mount(el, ctx) {
        if (!ctx?.echarts?.init) {
            throw new Error('Host ECharts instance (ctx.echarts) is required for Heatmap visual');
        }
        const chart = ctx.echarts.init(el, undefined, { renderer: 'canvas' });
        function render(currentCtx) {
            const { options = {}, theme, format } = currentCtx;
            const fmt = (n) => typeof format?.number === 'function' ? format.number(n) : Number(n).toLocaleString();
            const { xLabels, yLabels, points } = buildHeatmapData(currentCtx);
            const values = points.map((p) => p[2]).filter((v) => Number.isFinite(v));
            const min = values.length ? Math.min(...values) : 0;
            const maxRaw = values.length ? Math.max(...values) : 1;
            const max = maxRaw === min ? min + 1 : maxRaw;
            const isDark = theme?.mode === 'dark';
            const textColor = isDark ? '#cbd5e1' : '#475569';
            const palette = theme?.palette?.length ? theme.palette : ['#2563eb'];
            chart.setOption({
                backgroundColor: 'transparent',
                tooltip: {
                    trigger: 'item',
                    confine: true,
                    formatter: (p) => {
                        const [xi, yi, v] = p.value || [];
                        return `${esc(xLabels[xi] ?? '')} · ${esc(yLabels[yi] ?? '')}<br/><strong>${esc(fmt(Number(v ?? 0)))}</strong>`;
                    },
                },
                grid: { top: 16, right: 16, bottom: 48, left: 16, containLabel: true },
                xAxis: {
                    type: 'category',
                    data: xLabels,
                    splitArea: { show: false },
                    axisLabel: { color: textColor, fontSize: 11 },
                },
                yAxis: {
                    type: 'category',
                    data: yLabels,
                    splitArea: { show: false },
                    axisLabel: { color: textColor, fontSize: 11 },
                },
                visualMap: {
                    min,
                    max,
                    calculable: false,
                    formatter: (v) => fmt(v),
                    textStyle: { color: textColor, fontSize: 11 },
                    itemHeight: 120,
                    orient: 'horizontal',
                    left: 'center',
                    bottom: 0,
                    inRange: {
                        color: [
                            options.colorFrom || '#e0f3f8',
                            options.colorMid || palette[0],
                            options.colorTo || '#004a4d',
                        ],
                    },
                },
                series: [
                    {
                        name: 'Heatmap',
                        type: 'heatmap',
                        data: points,
                        label: {
                            show: Boolean(options.showDataLabel),
                            color: '#ffffff',
                            textBorderColor: 'rgba(0,0,0,0.45)',
                            textBorderWidth: 2,
                            fontSize: 11,
                            formatter: (p) => fmt(Number(p.value?.[2] ?? 0)),
                        },
                        emphasis: {
                            itemStyle: {
                                shadowBlur: 10,
                                shadowColor: 'rgba(0, 0, 0, 0.5)',
                            },
                        },
                    },
                ],
                legend: { show: false },
            }, true);
            chart.resize();
        }
        render(ctx);
        return {
            update(nextCtx) {
                render(nextCtx);
            },
            destroy() {
                chart.dispose();
            },
        };
    },
};
export default plugin;
