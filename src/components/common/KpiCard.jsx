import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

const ACCENT_THEMES = {
  gold: {
    cardBg: 'bg-gradient-to-br from-white via-[#FFFFFF] to-[#FFF9ED]',
    strip: 'from-[#F7D982] to-[#E9B949]',
    iconBox:
      'bg-gradient-to-br from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-sm shadow-[#E9B949]/30',
    badgeText: 'text-[#541D27] bg-[#fff5d6] border-[#E9B949]/50',
    orb: 'bg-[#F7D982]/25',
    valueText: 'text-[#541D27]',
  },
  berry: {
    cardBg: 'bg-gradient-to-br from-white via-[#FFFFFF] to-[#fcf4f5]',
    strip: 'from-[#8F2635] to-[#b54252]',
    iconBox:
      'bg-gradient-to-br from-[#8F2635] to-[#541D27] text-[#FFF9ED] shadow-sm shadow-[#8F2635]/25',
    badgeText: 'text-[#8F2635] bg-[#fcf4f5] border-[#8F2635]/25',
    orb: 'bg-[#8F2635]/10',
    valueText: 'text-[#541D27]',
  },
  burgundy: {
    cardBg: 'bg-gradient-to-br from-[#541D27] via-[#481720] to-[#3a1119] text-[#FFF9ED]',
    strip: 'from-[#F7D982] to-[#E9B949]',
    iconBox:
      'bg-gradient-to-br from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-sm shadow-black/20',
    badgeText: 'text-[#F7D982] bg-white/10 border-[#E9B949]/30',
    orb: 'bg-[#E9B949]/14',
    valueText: 'text-[#F7D982]',
    dark: true,
  },
};

function resolveTheme(accent) {
  if (accent === 'burgundy' || accent === 'navy' || accent === 'royal' || accent === 'indigo') {
    return ACCENT_THEMES.burgundy;
  }
  if (
    accent === 'berry' ||
    accent === 'red' ||
    accent === 'purple' ||
    accent === 'orange' ||
    accent === 'citrus'
  ) {
    return ACCENT_THEMES.berry;
  }
  return ACCENT_THEMES.gold;
}

export default function KpiCard({
  label,
  value,
  change,
  trend = 'neutral',
  subtitle,
  icon: Icon,
  accent = 'gold',
  variant = 'default',
}) {
  const trendConfig = {
    up: {
      icon: ArrowUpRight,
      classes: 'bg-[#fff5d6] text-[#541D27] border-[#E9B949]/60',
    },
    down: {
      icon: ArrowDownRight,
      classes: 'bg-[#fcf4f5] text-[#8F2635] border-[#8F2635]/25',
    },
    neutral: {
      icon: Minus,
      classes: 'bg-[#FFF9ED] text-[#75645F] border-[#d9c6a5]/60',
    },
  };

  const theme = resolveTheme(accent);
  const { icon: TrendIcon, classes } = trendConfig[trend] || trendConfig.neutral;
  const isDark = Boolean(theme.dark);

  if (variant === 'split') {
    return (
      <div
        className={`ig-card ig-card-interactive relative flex flex-col justify-between overflow-hidden rounded-2xl p-5 ${theme.cardBg}`}
      >
        <div
          className={`absolute inset-y-0 left-0 w-1.5 bg-gradient-to-b ${theme.strip}`}
          aria-hidden="true"
        />
        <div
          className={`pointer-events-none absolute -right-6 -bottom-6 h-24 w-24 rounded-full blur-xl ${theme.orb}`}
          aria-hidden="true"
        />

        <div className="relative flex items-center justify-between gap-3 pl-1.5">
          {Icon && (
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${theme.iconBox}`}
            >
              <Icon className="h-5.5 w-5.5" />
            </div>
          )}
          <div className="min-w-0 flex-1 text-right">
            <p
              className={`text-[11px] font-bold tracking-wider uppercase ${
                isDark ? 'text-[#F7D982]/85' : 'text-[#75645F]'
              }`}
            >
              {label}
            </p>
            <p
              className={`ig-heading mt-1 text-2xl font-extrabold tracking-tight tabular-nums sm:text-3xl ${theme.valueText}`}
            >
              {value}
            </p>
          </div>
        </div>

        {(change || subtitle) && (
          <div
            className={`relative mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 pl-1.5 ${
              isDark ? 'border-white/12' : 'border-[#E9B949]/25'
            }`}
          >
            {change && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
              >
                <TrendIcon className="h-3.5 w-3.5" />
                {change}
              </span>
            )}
            {subtitle && (
              <span
                className={`text-xs font-semibold ${
                  isDark ? 'text-[#f3e6e4]' : 'text-[#75645F]'
                }`}
              >
                {subtitle}
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`ig-card ig-card-interactive relative flex flex-col justify-between overflow-hidden rounded-2xl p-5 ${theme.cardBg} ${
        isDark ? 'border-[#3a1119] shadow-lg shadow-[#3a1119]/20' : ''
      }`}
    >
      <div
        className={`absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r ${theme.strip}`}
        aria-hidden="true"
      />
      <div
        className={`pointer-events-none absolute -top-8 -right-8 h-24 w-24 rounded-full blur-xl ${theme.orb}`}
        aria-hidden="true"
      />

      <div className="relative flex items-start justify-between gap-3 pt-1">
        <div className="min-w-0">
          <span
            className={`inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-bold tracking-wider uppercase ${theme.badgeText}`}
          >
            {label}
          </span>
          <p
            className={`ig-heading mt-3 text-2xl font-extrabold tracking-tight tabular-nums sm:text-3xl ${theme.valueText}`}
          >
            {value}
          </p>
        </div>
        {Icon && (
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${theme.iconBox}`}
          >
            <Icon className="h-5 w-5" />
          </div>
        )}
      </div>

      {(change || subtitle) && (
        <div
          className={`relative mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 ${
            isDark ? 'border-white/12' : 'border-[#E9B949]/25'
          }`}
        >
          {change && (
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${classes}`}
            >
              <TrendIcon className="h-3.5 w-3.5" />
              {change}
            </span>
          )}
          {subtitle && (
            <span
              className={`text-xs font-medium ${
                isDark ? 'text-[#f3e6e4]' : 'text-[#75645F]'
              }`}
            >
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
