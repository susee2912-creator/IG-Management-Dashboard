const STATUS_STYLES = {
  // Positive / green
  'On Track': 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  Completed: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  Cleared: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  Optimal: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  Delivered: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  Confirmed: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  Approved: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  Settled: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  'Fully Staffed': 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  Active: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  Enabled: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
  New: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',

  // In-progress / navy-blue
  'In Transit': 'bg-navy-50 text-navy-800 border-navy-700/20',
  'In Progress': 'bg-navy-50 text-navy-800 border-navy-700/20',
  Dispatched: 'bg-navy-50 text-navy-800 border-navy-700/20',

  // Warning / amber
  Attention: 'bg-amber-50 text-amber-800 border-amber-300',
  Pending: 'bg-amber-50 text-amber-800 border-amber-300',
  'Pending Review': 'bg-amber-50 text-amber-800 border-amber-300',
  'Pending Approval': 'bg-amber-50 text-amber-800 border-amber-300',
  'Pending Setup': 'bg-amber-50 text-amber-800 border-amber-300',
  Inspection: 'bg-amber-50 text-amber-800 border-amber-300',
  'Under Review': 'bg-amber-50 text-amber-800 border-amber-300',
  'Priority Dispatch': 'bg-amber-50 text-amber-800 border-amber-300',
  'Duplicate in DB': 'bg-amber-50 text-amber-800 border-amber-300',
  'Duplicate in File': 'bg-amber-50 text-amber-800 border-amber-300',

  // Negative / muted
  Delayed: 'bg-rose-50 text-rose-800 border-rose-300',
  Warning: 'bg-rose-50 text-rose-800 border-rose-300',
  Inactive: 'bg-rose-50 text-rose-800 border-rose-300',
  Disabled: 'bg-slate-100 text-slate-600 border-slate-300',
};

export default function StatusBadge({ status }) {
  const styleClass =
    STATUS_STYLES[status] || 'bg-slate-100 text-slate-700 border-slate-200';

  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${styleClass}`}
    >
      {status}
    </span>
  );
}
