export const DEPARTMENT_CATALOG = [
  {
    id: 'sales',
    name: 'Sales',
    shortName: 'Sales',
    code: 'DEPT-01',
    route: '/sales',
    icon: 'TrendingUp',
    csvFormatName: 'Sales Data CSV',
    description:
      'Manages wholesale accounts, retail chain fulfillment, regional demand, and order realization.',
  },
  {
    id: 'inventory',
    name: 'Inventory',
    shortName: 'Inventory',
    code: 'DEPT-02',
    route: '/inventory',
    icon: 'ThermometerSnowflake',
    csvFormatName: 'Inventory CSV',
    description:
      'Monitors cold storage inventory, warehouse capacity, stock aging, and lot readiness.',
  },
  {
    id: 'import-procurement',
    name: 'Import & Procurement',
    shortName: 'Imports',
    code: 'DEPT-03',
    route: '/import-procurement',
    icon: 'Ship',
    csvFormatName: 'Total Summary CSV',
    description:
      'Oversees international fruit sourcing, supplier purchase orders, customs clearance, and port arrivals.',
  },
  {
    id: 'logistics',
    name: 'Logistics & Distribution',
    shortName: 'Logistics',
    code: 'DEPT-04',
    route: '/logistics',
    icon: 'Truck',
    csvFormatName: 'Logistics CSV',
    description:
      'Tracks refrigerated fleet dispatches, inter-hub transit routes, delivery timeliness, and last-mile handoffs.',
  },
  {
    id: 'finance',
    name: 'Finance',
    shortName: 'Finance',
    code: 'DEPT-05',
    route: '/finance',
    icon: 'Landmark',
    csvFormatName: 'Finance CSV',
    description:
      'Tracks working capital allocation, trade payables/receivables, customs duty settlements, and cost variance.',
  },
  {
    id: 'hr-workforce',
    name: 'HR & Workforce',
    shortName: 'HR',
    code: 'DEPT-06',
    route: '/hr-workforce',
    icon: 'Users',
    csvFormatName: 'Workforce CSV',
    description:
      'Monitors shift attendance across cold hubs and distribution sites, safety compliance, and workforce allocation.',
  },
];

export const DATE_FILTER_OPTIONS = [
  { value: 'all', label: 'All Dates' },
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
  { value: 'quarter', label: 'Current Quarter' },
];
