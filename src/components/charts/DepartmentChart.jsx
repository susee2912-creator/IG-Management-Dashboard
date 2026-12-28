import { useId } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const VIBRANT_PALETTE = [
  '#E9B949', // Primary Golden Yellow
  '#8F2635', // Deep Berry Red
  '#F7D982', // Soft Yellow
  '#541D27', // Dark Burgundy
  '#c98c2b', // Warm Ochre Gold
  '#b44b5a', // Soft Rose Berry
];

const BAR_GRADIENT_STOPS = [
  ['#F7D982', '#E9B949'], // Soft to Primary Golden Yellow
  ['#a83c4c', '#8F2635'], // Soft to Deep Berry Red
  ['#E9B949', '#c99324'], // Rich Golden Yellow
  ['#7b2330', '#541D27'], // Berry to Dark Burgundy
  ['#f5d06c', '#d89f2c'], // Warm Gold
  ['#9b3342', '#6e1f2b'], // Muted Burgundy
];

const TOOLTIP_STYLE = {
  backgroundColor: 'rgba(255, 255, 255, 0.98)',
  border: '1px solid #E9B949',
  borderRadius: '14px',
  fontSize: '12px',
  padding: '10px 14px',
  color: '#541D27',
  boxShadow: '0 14px 28px -10px rgba(84, 29, 39, 0.2)',
};

function formatCompactTick(val) {
  if (typeof val !== 'number' || !Number.isFinite(val)) return val;
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(0)}k`;
  return val;
}

export default function DepartmentChart({ config }) {
  const uid = useId().replace(/:/g, '');
  const {
    type,
    data,
    xKey,
    series = [],
    nameKey,
    valueKey,
    multiColor = false,
  } = config;

  if (!data || data.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-[#75645F]">
        No chart data available
      </div>
    );
  }

  if (type === 'pie') {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            dataKey={valueKey}
            nameKey={nameKey}
            cx="50%"
            cy="46%"
            innerRadius="52%"
            outerRadius="80%"
            paddingAngle={3}
          >
            {data.map((entry, idx) => (
              <Cell
                key={entry[nameKey] || idx}
                fill={VIBRANT_PALETTE[idx % VIBRANT_PALETTE.length]}
              />
            ))}
          </Pie>
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend
            verticalAlign="bottom"
            iconType="circle"
            wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
          />
        </PieChart>
      </ResponsiveContainer>
    );
  }

  if (type === 'line') {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 14, left: -8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#efe2c4" vertical={false} />
          <XAxis
            dataKey={xKey}
            tick={{ fontSize: 11, fill: '#75645F' }}
            axisLine={{ stroke: '#e5d4ad' }}
            tickLine={false}
          />
          <YAxis
            tick={{ fontSize: 11, fill: '#75645F' }}
            axisLine={false}
            tickLine={false}
            tickFormatter={formatCompactTick}
          />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
          {series.map((s, idx) => {
            const strokeColor = s.color || VIBRANT_PALETTE[idx % VIBRANT_PALETTE.length];
            return (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.name}
                stroke={strokeColor}
                strokeWidth={2.75}
                dot={{ r: 3.5, fill: strokeColor, strokeWidth: 2, stroke: '#ffffff' }}
                activeDot={{ r: 6 }}
              />
            );
          })}
        </LineChart>
      </ResponsiveContainer>
    );
  }

  if (type === 'area') {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 14, left: -8, bottom: 0 }}>
          <defs>
            {series.map((s, idx) => {
              const color = s.color || VIBRANT_PALETTE[idx % VIBRANT_PALETTE.length];
              const secondary = s.secondaryColor || '#F7D982';
              return (
                <linearGradient key={s.key} id={`${uid}-area-${idx}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={color} stopOpacity={0.38} />
                  <stop offset="55%" stopColor={secondary} stopOpacity={0.18} />
                  <stop offset="100%" stopColor={secondary} stopOpacity={0.02} />
                </linearGradient>
              );
            })}
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#efe2c4" vertical={false} />
          <XAxis
            dataKey={xKey}
            tick={{ fontSize: 11, fill: '#75645F' }}
            axisLine={{ stroke: '#e5d4ad' }}
            tickLine={false}
          />
          <YAxis
            tick={{ fontSize: 11, fill: '#75645F' }}
            axisLine={false}
            tickLine={false}
            tickFormatter={formatCompactTick}
          />
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
          {series.map((s, idx) => {
            const color = s.color || VIBRANT_PALETTE[idx % VIBRANT_PALETTE.length];
            return (
              <Area
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.name}
                stroke={color}
                fill={`url(#${uid}-area-${idx})`}
                strokeWidth={2.75}
                activeDot={{ r: 6, fill: color, stroke: '#ffffff', strokeWidth: 2 }}
              />
            );
          })}
        </AreaChart>
      </ResponsiveContainer>
    );
  }

  // Default: 'bar' or 'groupedBar'
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 10, right: 14, left: -8, bottom: 0 }}>
        <defs>
          {BAR_GRADIENT_STOPS.map(([start, end], idx) => (
            <linearGradient key={idx} id={`${uid}-bar-${idx}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={start} stopOpacity={0.96} />
              <stop offset="100%" stopColor={end} stopOpacity={0.92} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#efe2c4" vertical={false} />
        <XAxis
          dataKey={xKey}
          tick={{ fontSize: 11, fill: '#541D27', fontWeight: 600 }}
          axisLine={{ stroke: '#e5d4ad' }}
          tickLine={false}
          interval={0}
          angle={data.length > 5 ? -14 : 0}
          textAnchor={data.length > 5 ? 'end' : 'middle'}
          height={data.length > 5 ? 46 : 30}
        />
        <YAxis
          tick={{ fontSize: 11, fill: '#75645F' }}
          axisLine={false}
          tickLine={false}
          tickFormatter={formatCompactTick}
        />
        <Tooltip
          cursor={{ fill: 'rgba(233, 185, 73, 0.1)' }}
          contentStyle={TOOLTIP_STYLE}
        />
        {series.length > 1 && (
          <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />
        )}
        {series.map((s, sIdx) => {
          const fallbackColor = s.color || VIBRANT_PALETTE[sIdx % VIBRANT_PALETTE.length];
          return (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.name}
              fill={fallbackColor}
              radius={[9, 9, 2, 2]}
              maxBarSize={48}
            >
              {multiColor &&
                series.length === 1 &&
                data.map((entry, idx) => (
                  <Cell
                    key={entry[xKey] || idx}
                    fill={`url(#${uid}-bar-${idx % BAR_GRADIENT_STOPS.length})`}
                  />
                ))}
            </Bar>
          );
        })}
      </BarChart>
    </ResponsiveContainer>
  );
}
