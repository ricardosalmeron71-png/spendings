import { useState } from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Line, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { compactMoney } from '@/lib/format';
import { useColors } from '@/lib/theme';

/** Dona por categorías */
export function Donut({
  data,
  size = 180,
  thickness = 22,
  centerLabel,
  centerValue,
}: {
  data: { value: number; color: string }[];
  size?: number;
  thickness?: number;
  centerLabel?: string;
  centerValue?: string;
}) {
  const c = useColors();
  const total = data.reduce((s, d) => s + d.value, 0);
  const r = (size - thickness) / 2;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={c.cardAlt} strokeWidth={thickness} fill="none" />
          {total > 0 &&
            data.map((d, i) => {
              const len = (d.value / total) * circ;
              const gap = data.length > 1 ? Math.min(3, len / 3) : 0;
              const el = (
                <Circle
                  key={i}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  stroke={d.color}
                  strokeWidth={thickness}
                  strokeDasharray={`${Math.max(0, len - gap)} ${circ}`}
                  strokeDashoffset={-offset}
                  strokeLinecap="butt"
                  fill="none"
                />
              );
              offset += len;
              return el;
            })}
        </G>
      </Svg>
      {centerValue && <Text style={{ fontSize: 20, fontWeight: '800', color: c.text }}>{centerValue}</Text>}
      {centerLabel && <Text style={{ fontSize: 12, color: c.textMuted }}>{centerLabel}</Text>}
    </View>
  );
}

/** Barras dobles ingreso/gasto por mes */
export function IncomeExpenseBars({
  data,
  width,
  height = 180,
}: {
  data: { label: string; income: number; expense: number }[];
  width: number;
  height?: number;
}) {
  const c = useColors();
  const max = Math.max(1, ...data.flatMap((d) => [d.income, d.expense]));
  const chartH = height - 28;
  const groupW = width / Math.max(1, data.length);
  const barW = Math.min(16, groupW / 3.2);
  return (
    <Svg width={width} height={height}>
      {[0.25, 0.5, 0.75, 1].map((p) => (
        <Line key={p} x1={0} x2={width} y1={chartH - chartH * p} y2={chartH - chartH * p} stroke={c.border} strokeDasharray="4 4" />
      ))}
      {data.map((d, i) => {
        const x = i * groupW + groupW / 2;
        const hi = (d.income / max) * (chartH - 14);
        const he = (d.expense / max) * (chartH - 14);
        return (
          <G key={i}>
            <Rect x={x - barW - 2} y={chartH - hi} width={barW} height={hi} rx={4} fill={c.income} />
            <Rect x={x + 2} y={chartH - he} width={barW} height={he} rx={4} fill={c.expense} />
            <SvgText x={x} y={height - 8} fontSize={11} fill={c.textMuted} textAnchor="middle">
              {d.label}
            </SvgText>
          </G>
        );
      })}
      <SvgText x={2} y={10} fontSize={10} fill={c.textMuted}>
        {compactMoney(max)}
      </SvgText>
    </Svg>
  );
}

/** Línea acumulada del mes vs. presupuesto ideal */
export function CumulativeLine({
  values,
  budget,
  width,
  height = 160,
  todayIndex,
}: {
  values: number[];
  budget?: number;
  width: number;
  height?: number;
  todayIndex?: number;
}) {
  const c = useColors();
  const n = values.length;
  const max = Math.max(1, budget ?? 0, ...values) * 1.1;
  const x = (i: number) => (i / Math.max(1, n - 1)) * width;
  const y = (v: number) => height - (v / max) * height;
  const upto = todayIndex !== undefined ? values.slice(0, todayIndex + 1) : values;
  const path = upto.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ');
  const area = upto.length ? `${path} L${x(upto.length - 1)},${height} L0,${height} Z` : '';
  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id="g" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={c.primary} stopOpacity={0.35} />
          <Stop offset="1" stopColor={c.primary} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      {budget ? (
        <>
          <Line x1={0} y1={height} x2={width} y2={y(budget)} stroke={c.textMuted} strokeDasharray="5 5" strokeWidth={1.5} />
          <Line x1={0} y1={y(budget)} x2={width} y2={y(budget)} stroke={c.expense} strokeOpacity={0.5} strokeWidth={1} />
        </>
      ) : null}
      {area ? <Path d={area} fill="url(#g)" /> : null}
      {path ? <Path d={path} stroke={c.primary} strokeWidth={2.5} fill="none" strokeLinejoin="round" /> : null}
      {upto.length > 0 && <Circle cx={x(upto.length - 1)} cy={y(upto[upto.length - 1])} r={4.5} fill={c.primary} />}
    </Svg>
  );
}

/** Barras horizontales simples (por miembro, forma de pago, etc.) */
export function HBars({ data }: { data: { label: string; value: number; color: string }[] }) {
  const c = useColors();
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <View style={{ gap: 10 }}>
      {data.map((d, i) => (
        <View key={`${i}-${d.label}`}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
            <Text style={{ color: c.text, fontWeight: '600' }} numberOfLines={1}>
              {d.label}
            </Text>
            <Text style={{ color: c.textMuted, fontVariant: ['tabular-nums'] }}>{compactMoney(d.value)}</Text>
          </View>
          <View style={{ height: 10, backgroundColor: c.cardAlt, borderRadius: 5 }}>
            <View style={{ width: `${(d.value / max) * 100}%`, height: 10, backgroundColor: d.color, borderRadius: 5 }} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Cómo baja una deuda mes a mes: con el plan (línea llena) y como va hoy (punteada). Al tocar se lee cada mes. */
export function DebtLines({
  base,
  plan,
  labelOf,
  width,
  height = 170,
}: {
  base: number[];
  plan: number[] | null;
  labelOf: (month: number) => string;
  width: number;
  height?: number;
}) {
  const c = useColors();
  const [at, setAt] = useState<number | null>(null);
  const months = Math.max(base.length, plan?.length ?? 0) - 1;
  const max = Math.max(1, base[0] ?? 0, plan?.[0] ?? 0);
  const top = 8;
  const bottom = height - 20;
  const x = (i: number) => (i / Math.max(1, months)) * width;
  const y = (v: number) => bottom - (v / max) * (bottom - top);
  const line = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const pick = (px: number) => setAt(Math.max(0, Math.min(months, Math.round((px / Math.max(1, width)) * months))));
  const main = plan ?? base;
  const i = at ?? 0;
  return (
    <View>
      <Text style={{ color: c.text, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'], marginBottom: 6 }}>
        {labelOf(i)}: debes {compactMoney(main[i] ?? 0)}
        {plan ? ` · sin plan ${compactMoney(base[i] ?? 0)}` : ''}
      </Text>
      <View
        style={{ width, height, cursor: 'pointer' }}
        onStartShouldSetResponder={() => true}
        onResponderGrant={(e) => pick(e.nativeEvent.locationX)}
        onResponderMove={(e) => pick(e.nativeEvent.locationX)}
        onPointerMove={(e) => pick(e.nativeEvent.offsetX)}
      >
        <Svg width={width} height={height} pointerEvents="none">
          {[0, 0.5, 1].map((f) => (
            <Line key={f} x1={0} x2={width} y1={y(max * f)} y2={y(max * f)} stroke={c.border} strokeWidth={1} />
          ))}
          {plan ? <Path d={line(base)} stroke={c.textMuted} strokeWidth={2} strokeDasharray="5 4" fill="none" /> : null}
          <Path d={line(main)} stroke={c.primary} strokeWidth={2.5} fill="none" strokeLinejoin="round" />
          <Line x1={x(i)} x2={x(i)} y1={top} y2={bottom} stroke={c.textMuted} strokeOpacity={0.5} strokeWidth={1} />
          <Circle cx={x(i)} cy={y(main[i] ?? 0)} r={5} fill={c.primary} stroke={c.card} strokeWidth={2} />
          <SvgText x={width} y={y(max) + 14} fontSize={11} fill={c.textMuted} textAnchor="end">{compactMoney(max)}</SvgText>
          <SvgText x={0} y={height - 4} fontSize={11} fill={c.textMuted}>{labelOf(0)}</SvgText>
          <SvgText x={width} y={height - 4} fontSize={11} fill={c.textMuted} textAnchor="end">{labelOf(months)}</SvgText>
        </Svg>
      </View>
      {plan ? (
        <View style={{ flexDirection: 'row', gap: 16, marginTop: 8, flexWrap: 'wrap' }}>
          {[
            { label: `Con el plan: ${labelOf(plan.length - 1)}`, color: c.primary, style: 'solid' as const },
            { label: `Como vas: ${labelOf(base.length - 1)}`, color: c.textMuted, style: 'dashed' as const },
          ].map((l) => (
            <View key={l.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 18, borderTopWidth: 2.5, borderColor: l.color, borderStyle: l.style }} />
              <Text style={{ color: c.text, fontSize: 12 }}>{l.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
