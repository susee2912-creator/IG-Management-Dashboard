const STATUS_STYLES = {
  // Positive / warm orchard & gold-balanced
  'On Track': 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  Completed: 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  Cleared: 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  Optimal: 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  Delivered: 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  Confirmed: 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  Approved: 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  Settled: 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  'Fully Staffed': 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  Active: 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  Enabled: 'bg-[#f2f8f4] text-[#2e6b4e] border-[#2e6b4e]/25',
  New: 'bg-[#fff9eb] text-[#541D27] border-[#E9B949]/60',

  // In-progress / soft gold & burgundy
  'In Transit': 'bg-[#fff7de] text-[#541D27] border-[#E9B949]/60',
  'In Progress': 'bg-[#fff7de] text-[#541D27] border-[#E9B949]/60',
  Dispatched: 'bg-[#fff7de] text-[#541D27] border-[#E9B949]/60',

  // Attention / golden amber
  Attention: 'bg-[#fef3d1] text-[#6d4e0e] border-[#E9B949]/70',
  Pending: 'bg-[#fef3d1] text-[#6d4e0e] border-[#E9B949]/70',
  'Pending Review': 'bg-[#fef3d1] text-[#6d4e0e] border-[#E9B949]/70',
  'Pending Approval': 'bg-[#fef3d1] text-[#6d4e0e] border-[#E9B949]/70',
  'Pending Setup': 'bg-[#fef3d1] text-[#6d4e0e] border-[#E9B949]/70',
  Inspection: 'bg-[#fef3d1] text-[#6d4e0e] border-[#E9B949]/70',
  'Under Review': 'bg-[#fef3d1] text-[#6d4e0e] border-[#E9B949]/70',
  'Priority Dispatch': 'bg-[#F7D982]/55 text-[#541D27] border-[#E9B949]',
  'Duplicate in DB': 'bg-[#fef3d1] text-[#6d4e0e] border-[#E9B949]/70',
  'Duplicate in File': 'bg-[#fef3d1] text-[#6d4e0e] border-[#E9B949]/70',

  // Negative / deep berry red
  Delayed: 'bg-[#fcf4f5] text-[#8F2635] border-[#8F2635]/25',
  Warning: 'bg-[#fcf4f5] text-[#8F2635] border-[#8F2635]/25',
  Inactive: 'bg-[#fcf4f5] text-[#8F2635] border-[#8F2635]/25',
  Disabled: 'bg-[#f6f1eb] text-[#75645F] border-[#d9c6a5]',
};

export default function StatusBadge({ status }) {
  const styleClass =
    STATUS_STYLES[status] || 'bg-[#FFF9ED] text-[#541D27] border-[#E9B949]/50';

  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-bold ${styleClass}`}
    >
      {status}
    </span>
  );
}
