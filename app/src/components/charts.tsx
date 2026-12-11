// Moisture charts. The green band is the healthy range: above the refill line
// (needs water below it) and up to full (wasting water above it).

import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";
import { colors, statusInfo } from "@/lib/theme";
import type { History, Status } from "@/lib/types";

function domain(values: number[], full: number, refill: number) {
  const lo = Math.min(refill - 4, ...values);
  const hi = Math.max(full + 5, ...values);
  return [Math.floor(lo), Math.ceil(hi)] as const;
}

function linePath(pts: { x: number; y: number }[][]) {
  return pts.map((seg) => seg.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("")).join("");
}

export function Sparkline({ values, full, refill, status, width = 140, height = 40 }: {
  values: (number | null)[]; full: number; refill: number; status: Status; width?: number; height?: number;
}) {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length < 2) return <View style={{ width, height }} />;
  const [lo, hi] = domain(nums, full, refill);
  const y = (m: number) => height - 2 - ((m - lo) / (hi - lo)) * (height - 4);
  const x = (i: number) => (i / (values.length - 1)) * width;
  const segs: { x: number; y: number }[][] = [[]];
  values.forEach((v, i) => (v === null ? segs.push([]) : segs[segs.length - 1].push({ x: x(i), y: y(v) })));
  return (
    <Svg width={width} height={height}>
      <Rect x={0} y={y(full)} width={width} height={y(refill) - y(full)} fill={colors.brandSoft} />
      <Path d={linePath(segs.filter((s) => s.length))} stroke={statusInfo[status].color} strokeWidth={2} fill="none" strokeLinejoin="round" />
    </Svg>
  );
}

/** A round gauge with the moisture percentage in the middle. */
export function MoistureRing({ moisture, full, status, size = 64 }: { moisture: number | null; full: number; status: Status; size?: number }) {
  const stroke = 7;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const share = moisture === null ? 0 : Math.min(1, moisture / (full + 10));
  const color = statusInfo[status].color;
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="#EDEFE8" strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none"
          strokeDasharray={`${c * share} ${c}`} strokeLinecap="round" transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.ringCenter]}>
        <Text style={[styles.ringValue, { color, fontSize: size * 0.28 }]}>{moisture === null ? "–" : `${moisture}%`}</Text>
      </View>
    </View>
  );
}

/** Two weeks of moisture with runs, skipped runs and rain marked. */
export function ZoneChart({ history, status }: { history: History; status: Status }) {
  const [width, setWidth] = useState(0);
  const height = 220;
  const pad = { l: 30, r: 8, t: 16, b: 34 };
  const pts = history.points;
  const chart = () => {
    if (pts.length < 2) return null;
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const [lo, hi] = domain(pts.map((p) => p.m), history.full, history.refill);
    const w = width - pad.l - pad.r, h = height - pad.t - pad.b;
    const x = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * w;
    const y = (m: number) => pad.t + (1 - (m - lo) / (hi - lo)) * h;
    const segs: { x: number; y: number }[][] = [[]];
    pts.forEach((p, i) => {
      if (i && p.t - pts[i - 1].t > 3 * 3600_000) segs.push([]);
      segs[segs.length - 1].push({ x: x(p.t), y: y(p.m) });
    });
    const ticks = history.days.filter((_, i, all) => all.length <= 8 || i % 2 === 0);
    const gridYs = [lo, Math.round((lo + hi) / 2), hi];
    return (
      <Svg width={width} height={height}>
        {history.rain.map((r) => {
          const a = Math.max(t0, r.start), b = Math.min(t1, r.start + 86_400_000);
          return b > a ? <Rect key={r.date} x={x(a)} y={pad.t} width={x(b) - x(a)} height={h} fill="#DCEBFA" opacity={0.7} /> : null;
        })}
        <Rect x={pad.l} y={y(history.full)} width={w} height={y(history.refill) - y(history.full)} fill={colors.brandSoft} />
        {gridYs.map((g) => (
          <G key={g}>
            <SvgText x={pad.l - 6} y={y(g) + 4} fontSize={10} fill={colors.muted} textAnchor="end">{g}</SvgText>
          </G>
        ))}
        <Line x1={pad.l} x2={pad.l + w} y1={y(history.full)} y2={y(history.full)} stroke={statusInfo.wet.color} strokeDasharray="4 4" strokeWidth={1} />
        <Line x1={pad.l} x2={pad.l + w} y1={y(history.refill)} y2={y(history.refill)} stroke={statusInfo.thirsty.color} strokeDasharray="4 4" strokeWidth={1} />
        <SvgText x={pad.l + w - 2} y={y(history.full) - 4} fontSize={10} fill={statusInfo.wet.color} textAnchor="end">full</SvgText>
        <SvgText x={pad.l + w - 2} y={y(history.refill) + 12} fontSize={10} fill={statusInfo.thirsty.color} textAnchor="end">refill</SvgText>
        <Path d={linePath(segs)} stroke={statusInfo[status].color} strokeWidth={2.2} fill="none" strokeLinejoin="round" />
        {history.runs.filter((r) => r.start >= t0).map((r) => (
          <Rect key={r.id} x={x(r.start) - 2} y={pad.t + h + 4} width={4} height={10} rx={2} fill={r.source === "manual" ? colors.gold : colors.water} />
        ))}
        {history.skipped.filter((s) => s.start >= t0).map((s) => (
          <Rect key={s.id} x={x(s.start) - 2} y={pad.t + h + 4} width={4} height={10} rx={2} fill="none" stroke={colors.muted} strokeWidth={1} />
        ))}
        {ticks.filter((d) => d.t >= t0 && d.t <= t1).map((d) => (
          <SvgText key={d.t} x={x(d.t)} y={height - 4} fontSize={10} fill={colors.muted} textAnchor="middle">{d.label}</SvgText>
        ))}
      </Svg>
    );
  };
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height }}>
      {width > 0 && (chart() ?? <Text style={styles.empty}>Not enough readings yet. A real WH51 sends one about every 70 seconds.</Text>)}
    </View>
  );
}

export function ChartLegend() {
  const item = (color: string, label: string, hollow = false) => (
    <View style={styles.legendItem}>
      <View style={[styles.legendSwatch, hollow ? { borderWidth: 1, borderColor: color } : { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
  return (
    <View style={styles.legend}>
      {item(colors.brandSoft, "healthy range")}
      {item(colors.water, "run")}
      {item(colors.gold, "test run")}
      {item(colors.muted, "skipped", true)}
      {item("#DCEBFA", "rain")}
    </View>
  );
}

const styles = StyleSheet.create({
  ringCenter: { alignItems: "center", justifyContent: "center" },
  ringValue: { fontWeight: "800" },
  empty: { color: colors.muted, fontSize: 13, padding: 16 },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 8 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendSwatch: { width: 10, height: 10, borderRadius: 3 },
  legendText: { fontSize: 12, color: colors.muted },
});
