export const COMPANY_KNOWLEDGE = {
  company: {
    name: 'IG International',
    overview:
      'IG International operates in fresh-fruit import, storage, distribution, marketing, and farming.',
    dashboardPurpose:
      'Internal management portal for cross-departmental operational visibility, CSV data ingestion, KPI tracking, and auditability.',
  },

  aiGuardrails: {
    dataAvailabilityRule:
      'Always ground every business answer in live tool results. Never invent figures or assume data exists in empty departments.',
    transparencyAndAssumptionsRule:
      'Present confirmed figures clearly and naturally with units and currency. Do not show multiple alternative valuation formulas or lengthy technical disclaimers unless the user explicitly asks for methodology details.',
    multiCurrencyRule:
      'Never combine distinct currencies (such as INR, USD, and AUD in Imports) into a single combined monetary sum; always report each currency separately.',
    quantityRule:
      'Product quantities represent item/pack units (such as cartons, bags, or crates), not shipping containers.',
    confidentialityRule:
      'Never expose passwords, API keys, authentication tokens, or personal contact/HR details (such as mobile numbers, WhatsApp flags, driver phone numbers, personal emails, or salaries).',
  },

  // Business context — live counts and records always come from MongoDB queries.
  departments: [
    {
      id: 'sales',
      name: 'Sales',
      csvFormatName: 'Sales Data CSV',
      businessContextOnly: true,
      hasConfirmedCsvSchema: true,
      purpose:
        'Manages wholesale accounts, retail chain fulfillment, regional demand, and order realization.',
    },
    {
      id: 'inventory',
      name: 'Inventory',
      csvFormatName: 'Inventory CSV',
      businessContextOnly: true,
      hasConfirmedCsvSchema: true,
      purpose:
        'Monitors cold storage inventory, warehouse capacity, stock aging, and lot readiness.',
    },
    {
      id: 'import-procurement',
      name: 'Import & Procurement',
      csvFormatName: 'Total Summary CSV',
      businessContextOnly: true,
      hasConfirmedCsvSchema: true,
      purpose:
        'Oversees international fruit sourcing, supplier purchase orders, customs clearance, and port arrivals.',
    },
    {
      id: 'logistics',
      name: 'Logistics & Distribution',
      csvFormatName: 'Logistics CSV',
      businessContextOnly: true,
      hasConfirmedCsvSchema: false,
      purpose:
        'Tracks refrigerated fleet dispatches, inter-hub transit routes, delivery timeliness, and last-mile handoffs.',
    },
    {
      id: 'finance',
      name: 'Finance',
      csvFormatName: 'Finance CSV',
      businessContextOnly: true,
      hasConfirmedCsvSchema: false,
      purpose:
        'Tracks working capital allocation, trade payables/receivables, customs duty settlements, and cost variance.',
    },
    {
      id: 'hr-workforce',
      name: 'HR & Workforce',
      csvFormatName: 'Workforce CSV',
      businessContextOnly: true,
      hasConfirmedCsvSchema: false,
      purpose:
        'Monitors shift attendance across cold hubs and distribution sites, safety compliance, and workforce allocation.',
    },
  ],

  kpiDefinitions: {
    numberOfContainers: {
      label: 'Number of Containers',
      importProcurementRule:
        'Distinct non-empty "Customer/Vendor Ref. No." values are reported separately from total row count and strict ISO-6346 container IDs (4 letters + 7 digits). The "No of Container" column is a per-row indicator (1 per row, including canceled rows) and must NOT be summed as a distinct container count. Duplicate references, Canceled = "Y" rows, and incomplete/malformed references must be reported explicitly rather than conflated.',
      quantityDistinction:
        'Product Quantity (such as "order qty" or stock "Quantity") measures fruit/item units (e.g., boxes, cartons, weight) and must NOT be assumed to represent container counts.',
      otherDepartmentsNote:
        'For Inventory, "IntrSerial" distinct count is reported only as a raw reference count and is not yet confirmed as a container KPI rule.',
    },
    calculationAssumptions: {
      salesRowTotal:
        'Sales totals sum the Sales line-item revenue (Row Total) in INR unless another explicit Currency column is present.',
      inventoryValuation:
        'Inventory valuation is verified dynamically from the uploaded records. When Rate matches Quantity × List Price across source records, Rate is confirmed as the line-item stock value and List Price as the unit price; never multiply Quantity × Rate. If the field relationship cannot be verified, state clearly that valuation cannot yet be confirmed.',
      importInvoiceValue:
        'Imports Invoice Value and DUTY contain multiple currencies (such as INR, USD, and AUD) and a Canceled (Y/N) flag. Totals are always grouped by currency.',
    },
  },

  knowledgeClassification: {
    confirmedCsvFields: {
      description:
        'CSV column names observed in department CSVs (listed in dataDictionary). Additional departments (Logistics, Finance, HR) become automatically queryable via live MongoDB inspection as soon as CSVs are uploaded and mapped.',
      departmentsCovered: ['sales', 'inventory', 'import-procurement'],
      departmentsPendingCsvUpload: ['logistics', 'finance', 'hr-workforce'],
    },
    proposedInterpretations: [
      {
        departmentId: 'inventory',
        field: 'IntrSerial',
        status: 'proposed_unconfirmed',
        note: 'Observed in Inventory CSV; distinct count can be reported as raw serial count, with a note that container equivalence requires confirmation.',
      },
    ],
    businessRulesRequiringConfirmation: [
      {
        topic: 'Document Status & Cancellation Codes (Imports)',
        details:
          'Exact meanings of abbreviated "Document Status" codes (e.g., "C", "O") and whether "Canceled" = "Y" rows should be excluded from executive KPIs; AI shows both total and active (non-canceled) figures.',
      },
      {
        topic: 'Sales Row Total Accounting Rules',
        details:
          'Sales Data CSV does not specify currency, tax inclusion/exclusion, or return/credit-memo indicators; AI reports raw "Row Total" sums with this assumption noted.',
      },
      {
        topic: 'Inventory Rate & List Price Valuation Basis',
        details:
          'Whether "Rate" and "List Price" represent per-unit cost, selling price, or tariff; AI reports Quantity * List Price and Quantity * Rate with assumptions clearly stated.',
      },
      {
        topic: 'Date Definitions for Filtering & Reporting',
        details:
          'Authoritative reporting date per department: Posting_date (YYYYMMDD) in Sales, DATE vs. Admission Date in Inventory, Posting Date vs. ETA vs. Whse Arrvl Date in Imports.',
      },
    ],
  },

  dataDictionary: {
    sales: {
      csvFormatName: 'Sales Data CSV',
      fields: [
        { name: 'Document Number', description: 'Sales invoice or order document identifier.' },
        { name: 'Posting_date', description: 'Accounting/posting date (YYYYMMDD format).' },
        { name: 'Customer/Vendor Code', description: 'Customer business account code.' },
        { name: 'Customer/Vendor Name', description: 'Customer business account name.' },
        { name: 'Item No.', description: 'Sold item SKU/code.' },
        { name: 'Item/Service Description', description: 'Sold product description.' },
        { name: 'Product Category', description: 'Fruit/product category.' },
        { name: 'VARIETY', description: 'Specific fruit variety.' },
        { name: 'Grade', description: 'Product grade classification.' },
        { name: 'Country', description: 'Origin country of product.' },
        { name: 'Quantity', description: 'Sold quantity in item units (not containers).' },
        { name: 'Row Total', description: 'Line-item monetary total (raw CSV amount).' },
        { name: 'List Price', description: 'Line-item list price.' },
        { name: 'Zone', description: 'Sales region or geographic zone.' },
        { name: 'GROUPNAME', description: 'Customer business channel/type (e.g., WHOLESALE, SUPERMARKET).' },
        { name: 'Group Name', description: 'Regional customer group classification.' },
        { name: 'BP Type', description: 'Business partner type code.' },
        { name: 'Sales Employee', description: 'Sales representative numeric code.' },
        { name: 'Sales_Employee_Name', description: 'Sales representative identifier/name.' },
      ],
      restrictedPersonalFields: ['Mobile Phone', 'Whatsapp'],
    },

    inventory: {
      csvFormatName: 'Inventory CSV',
      fields: [
        { name: 'Item No.', description: 'Inventory SKU or item code.' },
        { name: 'Item Description', description: 'Item description including pack/class details.' },
        { name: 'Supplier Name', description: 'Supplier name associated with the stock lot.' },
        { name: 'Quantity', description: 'Stock quantity in inventory units (not containers).' },
        { name: 'Warehouse Name', description: 'Cold storage / warehouse facility name.' },
        { name: 'Location', description: 'Mapped warehouse facility location.' },
        { name: 'Product Category', description: 'Fruit/commodity category.' },
        { name: 'VARIETY', description: 'Specific fruit variety.' },
        { name: 'Country', description: 'Country of origin.' },
        { name: 'Grade', description: 'Quality/grade classification.' },
        { name: 'Admission Date', description: 'Date stock entered the facility.' },
        { name: 'DATE', description: 'Inventory snapshot date used as mapped record date.' },
        { name: 'Aging', description: 'Stock aging duration/bucket in storage.' },
        { name: 'City', description: 'City where the facility is located.' },
        { name: 'Zone', description: 'Geographic/operational zone.' },
        { name: 'BatchNum', description: 'Mapped primary batch identifier.' },
        { name: 'IntrSerial', description: 'Serial/lot reference (unconfirmed as container KPI).' },
        { name: 'Rate', description: 'Line-item stock value when verified equal to Quantity × List Price (not assumed to be a per-unit rate).' },
        { name: 'List Price', description: 'Per-unit list price associated with the stock lot.' },
      ],
    },

    'import-procurement': {
      csvFormatName: 'Total Summary CSV',
      fields: [
        { name: 'Document Number', description: 'ERP/import document identifier.' },
        { name: 'Document Status', description: 'Abbreviated status code (e.g., C, O).' },
        { name: 'Canceled', description: 'Cancellation flag (Y/N).' },
        { name: 'Product_Cat', description: 'Fruit/commodity category.' },
        { name: 'Variety', description: 'Specific fruit variety or cultivar.' },
        { name: 'COUNTRY OF ORIGIN', description: 'Source country of the shipment.' },
        { name: 'Posting Date', description: 'Posting date used as mapped record date.' },
        { name: 'ETD', description: 'Estimated Time of Departure from origin port.' },
        { name: 'ETA', description: 'Estimated Time of Arrival at destination port.' },
        { name: 'Shipping Line', description: 'Ocean carrier or shipping line.' },
        { name: 'VESSEL NAME', description: 'Ship/vessel name.' },
        { name: 'PORT', description: 'Destination port of entry.' },
        { name: 'DISPATCH LOCATION', description: 'Mapped dispatch destination/location.' },
        { name: 'Whse Arrvl Date', description: 'Date cargo arrived at warehouse.' },
        { name: 'order qty', description: 'Order quantity in product/item units (not containers).' },
        { name: 'Document Currency', description: 'Currency code of the document (e.g., INR, USD, AUD).' },
        { name: 'Invoice Value', description: 'Document invoice value in Document Currency (may be 0 when unpopulated for a currency such as INR).' },
        { name: 'DUTY', description: 'Customs duty amount (may be blank across rows if unpopulated).' },
        { name: 'Customer/Vendor Ref. No.', description: 'Container reference identifier (may include duplicates, canceled rows, and incomplete/malformed entries).' },
        { name: 'No of Container', description: 'Per-row container line indicator (1 per row; summing equals row count, not distinct containers).' },
        { name: 'Type', description: 'Metadata export timestamp/date-like column in Total Summary CSV, not a shipment or container type.' },
      ],
      restrictedPersonalFields: ['Driver Contact No'],
    },

    logistics: {
      csvFormatName: 'Logistics CSV',
      schemaStatus: 'dynamic_on_upload',
      fields: [],
    },

    finance: {
      csvFormatName: 'Finance CSV',
      schemaStatus: 'dynamic_on_upload',
      fields: [],
    },

    'hr-workforce': {
      csvFormatName: 'Workforce CSV',
      schemaStatus: 'dynamic_on_upload',
      fields: [],
    },
  },
};

export default COMPANY_KNOWLEDGE;
