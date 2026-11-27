export type RecordLine = {
  nodeId: string;
  blockId?: string;
  nodeName: string;
  runId: string;
  runLabel: string;
  key: string;
  xKey: string;
  points: { x: number; y: number }[];
  pointCount: number;
  sampled: boolean;
  contentVersion?: string;
  sources: any[];
};

const seriesTokens = Array.from({ length: 16 }, (_, index) => `--chart-${index + 1}`);
const axisToken = "--color-muted";
const gridToken = "--color-line";
export const CHART_COLORS = seriesTokens.map((token) => `var(${token})`);
export const AXIS_INK = `var(${axisToken})`;
export const GRID_INK = `var(${gridToken})`;

export function readChartColors(host: HTMLElement) {
  const style = getComputedStyle(host);
  const read = (token: string) => style.getPropertyValue(token).trim();
  return { series: seriesTokens.map(read), axis: read(axisToken), grid: read(gridToken) };
}

/** Canvas needs resolved colors. The plot can repaint in place and retain its current scale. */
export function watchChartColors(host: HTMLElement, update: (colors: ReturnType<typeof readChartColors>) => void) {
  const observer = new MutationObserver(() => update(readChartColors(host)));
  observer.observe(host.ownerDocument.documentElement, { attributeFilter: ["data-dark"] });
  return () => observer.disconnect();
}

/** Stable across blocks, dialogs and reloads: the run identity, not its position, picks the colour. */
export function runColor(nodeId: string, runId: string, blockId?: string) {
  let hash = 2166136261;
  for (const char of nodeId + "\u0000" + (blockId ? blockId + "\u0000" : "") + runId) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % CHART_COLORS.length;
}
export const runKey = (line: { nodeId: string; blockId?: string; runId: string }) =>
  JSON.stringify(line.blockId ? [line.nodeId, line.blockId, line.runId] : [line.nodeId, line.runId]);
const numberFormat = new Intl.NumberFormat(undefined, {
  maximumSignificantDigits: 5,
});
export const format = (value: number) =>
  Number.isFinite(value) ? numberFormat.format(value) : "—";
export const formatValue = (value: number | null) =>
  value === null ? "—" : format(value);

export function tickFormat(value: number) {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  const magnitude = Math.abs(value);
  if (magnitude >= 1e6 || magnitude < 1e-3)
    return value.toExponential(1).replace("e+", "e");
  const digits = Math.max(0, 3 - 1 - Math.floor(Math.log10(magnitude)));
  return Number(value.toFixed(Math.min(6, digits))).toString();
}

/** 1/2/5 × 10ⁿ steps so ticks read as round numbers instead of raw min/max fractions. */
export function niceTicks(low: number, high: number, target = 5) {
  if (!Number.isFinite(low) || !Number.isFinite(high) || high === low)
    return [low];
  const raw = (high - low) / Math.max(2, target);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10]
      .map((factor) => factor * magnitude)
      .find((candidate) => candidate >= raw) ?? raw;
  const ticks: number[] = [];
  for (
    let value = Math.ceil(low / step) * step;
    value <= high + step * 1e-9;
    value += step
  )
    ticks.push(Number(value.toPrecision(12)));
  return ticks.length ? ticks : [low, high];
}

/** Group the plot's flat series list into one stable array per metric. */
export function seriesByMetric(series: RecordLine[]) {
  const groups = new Map<string, RecordLine[]>();
  for (const line of series) {
    let group = groups.get(line.key);
    if (!group) groups.set(line.key, (group = []));
    group.push(line);
  }
  return [...groups];
}

export function lineLabel(line: RecordLine, multiNode: boolean) {
  return (multiNode ? line.nodeName + " · " : "") + line.runLabel;
}

const orderedPoints = new WeakMap<object, { x: number; y: number }[]>();
export function nearestPoint(
  points: { x: number; y: number }[],
  value: number,
) {
  if (!points.length) return null;
  let ordered = orderedPoints.get(points);
  if (!ordered) {
    ordered = points.every(
      (point, index) => !index || point.x >= points[index - 1].x,
    )
      ? points
      : [...points].sort((a, b) => a.x - b.x);
    orderedPoints.set(points, ordered);
  }
  points = ordered;
  if (value < points[0].x || value > points[points.length - 1].x) return null;
  let low = 0;
  let high = points.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].x < value) low = middle + 1;
    else high = middle;
  }
  const right = points[low];
  const left = points[Math.max(0, low - 1)];
  return Math.abs(left.x - value) <= Math.abs(right.x - value) ? left : right;
}

/** Cache sorted indices once so pointer handling uses binary search. */
export function pointIndex(xs: number[], ys: (number | null)[]) {
  const indices = xs
    .map((_, index) => index)
    .filter((index) => ys[index] !== null)
    .sort((a, b) => xs[a] - xs[b]);
  return (x: number) => {
    if (
      !indices.length ||
      x < xs[indices[0]] ||
      x > xs[indices[indices.length - 1]]
    )
      return null;
    let low = 0,
      high = indices.length - 1;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (xs[indices[middle]] < x) low = middle + 1;
      else high = middle;
    }
    const a = indices[Math.max(0, low - 1)],
      b = indices[low];
    return Math.abs(xs[a] - x) <= Math.abs(xs[b] - x) ? a : b;
  };
}

/** Per-series coordinates avoid a runs × union-of-steps matrix of mostly nulls. */
export function buildFacetedData(
  lines: RecordLine[],
): [number[], (number | null)[]][] {
  return [
    [[], []],
    ...lines.map((line): [number[], (number | null)[]] => {
      const xs: number[] = [],
        ys: (number | null)[] = [];
      for (let index = 0; index < line.points.length; index++) {
        const point = line.points[index];
        if (index && point.x < line.points[index - 1].x) {
          xs.push(line.points[index - 1].x);
          ys.push(null);
        }
        xs.push(point.x);
        ys.push(point.y);
      }
      return [xs, ys];
    }),
  ];
}

/** uPlot needs a real 2D canvas; test environments and locked-down browsers fall back to data views. */
export function canvasUsable() {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof window.HTMLCanvasElement === "undefined") return false;
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return false;
  try { return Boolean(document.createElement("canvas").getContext("2d")); } catch { return false; }
}

type RunIdentity = { nodeId: string; blockId?: string; runId: string };
/**
 * Colours for the runs shown together. Each run starts from its identity colour; when two runs
 * of the same view would share one, the later key moves to the next free colour. The result
 * depends only on the set of runs, so a ledger and its charts agree.
 */
export function assignRunColors(runs: RunIdentity[]): Map<string, number> {
  const keys = [...new Map(runs.map((run) => [runKey(run), run])).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const assigned = new Map<string, number>(), taken = new Set<number>();
  for (const [key, run] of keys) {
    let colour = runColor(run.nodeId, run.runId, run.blockId);
    if (taken.size < CHART_COLORS.length) while (taken.has(colour)) colour = (colour + 1) % CHART_COLORS.length;
    taken.add(colour);
    assigned.set(key, colour);
  }
  return assigned;
}

/** Exponential moving average with start-up bias correction; `weight` in [0, 1). */
export function smoothPoints(points: { x: number; y: number }[], weight: number) {
  if (!(weight > 0) || points.length < 3) return points;
  let average = 0, correction = 1;
  return points.map((point) => {
    average = average * weight + point.y * (1 - weight);
    correction *= weight;
    return { x: point.x, y: average / (1 - correction) };
  });
}

/** Metrics that share a prefix ("train/loss", "train/accuracy") read as one section. */
export function metricSections<T>(groups: [string, T][]): { prefix: string; items: [string, T][] }[] {
  const sections = new Map<string, [string, T][]>();
  for (const group of groups) {
    const cut = group[0].lastIndexOf("/"), prefix = cut > 0 ? group[0].slice(0, cut) : "";
    if (!sections.has(prefix)) sections.set(prefix, []);
    sections.get(prefix)!.push(group);
  }
  return [...sections].map(([prefix, items]) => ({ prefix, items }));
}

/** The most recent observation of a line, by x. */
export function lastPoint(points: { x: number; y: number }[]) {
  let last: { x: number; y: number } | null = null;
  for (const point of points) if (!last || point.x >= last.x) last = point;
  return last;
}

export type LedgerMetric = { key: string; values: Map<string, number> };

/** The most recent recorded value of each metric for each run. */
export function latestValues(series: RecordLine[], limit = 6, filter = ""): LedgerMetric[] {
  const needle = filter.trim().toLowerCase(), metrics = new Map<string, Map<string, number>>();
  for (const line of series) {
    if (needle && !line.key.toLowerCase().includes(needle)) continue;
    let values = metrics.get(line.key);
    if (!values) { if (metrics.size >= limit) continue; metrics.set(line.key, (values = new Map())); }
    const key = runKey(line), point = lastPoint(line.points);
    if (point && !values.has(key)) values.set(key, point.y);
  }
  return [...metrics].map(([key, values]) => ({ key, values }));
}
