/**
 * Aicser Histogram Visual Plug-in — Visual API v1 (`mount(el, ctx) -> { update, destroy }`).
 * Uses `ctx.echarts` provided by the host (`echartsHost.ts`).
 */
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function buildHistogramBins(ctx, fmt) {
    const raw = (ctx.data?.raw ?? {});
    if (Array.isArray(raw.bins) && raw.bins.length > 0) {
        const validBins = raw.bins.filter((b) => Array.isArray(b) && b.length === 2);
        const countsSource = Array.isArray(raw.y)
            ? raw.y
            : (raw.series?.[0]?.data ?? []);
        const counts = countsSource.map((v) => {
            const n = Number(Array.isArray(v) ? v[v.length - 1] : v);
            return Number.isFinite(n) ? n : 0;
        });
        const labels = validBins.map(([lo, hi]) => `${fmt(lo)}–${fmt(hi)}`);
        return { labels, counts };
    }
    const rows = Array.isArray(ctx.data?.rows) ? ctx.data.rows : [];
    const cols = Array.isArray(ctx.data?.columns) ? ctx.data.columns : [];
    const valueField = ctx.options?.valueField || cols[0]?.name || 'value';
    const nums = rows
        .map((r) => Number(r?.[valueField]))
        .filter((n) => Number.isFinite(n));
    if (nums.length === 0) {
        return { labels: [], counts: [] };
    }
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const binCount = Math.min(10, Math.max(1, Math.ceil(Math.sqrt(nums.length))));
    const step = max === min ? 1 : (max - min) / binCount;
    const counts = new Array(binCount).fill(0);
    for (const val of nums) {
        const idx = Math.min(binCount - 1, Math.floor((val - min) / step));
        counts[idx] += 1;
    }
    const labels = counts.map((_, i) => {
        const lo = Math.round((min + i * step) * 100) / 100;
        const hi = Math.round((min + (i + 1) * step) * 100) / 100;
        return `${fmt(lo)}–${fmt(hi)}`;
    });
    return { labels, counts };
}
const plugin = {
    mount(el, ctx) {
        if (!ctx?.echarts?.init) {
            throw new Error('Host ECharts instance (ctx.echarts) is required for Histogram visual');
        }
        const chart = ctx.echarts.init(el, undefined, { renderer: 'canvas' });
        function render(currentCtx) {
            const { options = {}, theme, format, t } = currentCtx;
            const fmt = (n) => typeof format?.number === 'function' ? format.number(n) : Number(n).toLocaleString();
            const { labels, counts } = buildHistogramBins(currentCtx, fmt);
            const total = counts.reduce((a, b) => a + b, 0);
            const palette = theme?.palette?.length ? theme.palette : ['#2563eb'];
            const isDark = theme?.mode === 'dark';
            const textColor = isDark ? '#cbd5e1' : '#475569';
            const countLabel = typeof t === 'function' ? t('count', 'Count') : 'Count';
            chart.setOption({
                backgroundColor: 'transparent',
                color: palette,
                tooltip: {
                    trigger: 'item',
                    confine: true,
                    formatter: (p) => {
                        const c = counts[p.dataIndex] ?? 0;
                        const pct = total > 0 ? `${((c / total) * 100).toFixed(1)}%` : '–';
                        return `${esc(labels[p.dataIndex] ?? '')}<br/><strong>${esc(fmt(c))} rows</strong> &middot; ${pct} of total`;
                    },
                },
                grid: { top: 20, right: 16, bottom: 28, left: 16, containLabel: true },
                xAxis: {
                    type: 'category',
                    data: labels,
                    axisLabel: { color: textColor, fontSize: 11 },
                },
                yAxis: {
                    type: 'value',
                    minInterval: 1,
                    axisLabel: { color: textColor, fontSize: 11, formatter: (v) => fmt(v) },
                },
                series: [
                    {
                        name: countLabel,
                        type: 'bar',
                        data: counts,
                        barCategoryGap: '2%',
                        itemStyle: { color: palette[0], borderRadius: 0 },
                        ...(options.showDataLabel
                            ? { label: { show: true, position: 'top', fontSize: 11, color: textColor } }
                            : {}),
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
