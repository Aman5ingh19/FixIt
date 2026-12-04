const { v4: uuidv4 } = require('uuid');
const serviceService = require('../../services/service.service');
const technicianService = require('../../services/technician.service');
const technicianRepository = require('../../repositories/technician.repository');
const requestService = require('../../services/request.service');
const reviewService = require('../../services/review.service');
const paymentService = require('../../services/payment.service');
const activityLogRepository = require('../../repositories/activityLog.repository');
const { createRequestSchema } = require('../../validators/request.validators');
const { TOOL_SCHEMAS } = require('./ai.validation');
const logger = require('../../config/logger');

const PRIORITY_LABELS = {
  0: 'Normal',
  1: 'High',
  2: 'Urgent',
};

const CANCELLABLE_STATUSES = ['PENDING', 'MATCHING', 'ASSIGNED'];

const CUSTOMER_ONLY_TOOLS = new Set([
  'collect_booking_details',
  'create_service_request',
  'get_my_requests',
  'get_request_details',
  'cancel_service_request',
  'get_payment_history',
  'get_payment_status',
]);

const TECHNICIAN_ONLY_TOOLS = new Set([
  'get_technician_profile',
  'get_available_jobs',
  'get_my_jobs',
  'update_technician_availability',
  'respond_to_job_request',
  'update_job_status',
]);

const ADMIN_ONLY_TOOLS = new Set([
  'admin_get_platform_stats',
  'admin_list_requests',
  'admin_list_technicians',
  'admin_get_payments',
  'admin_get_activity_logs',
  'admin_verify_technician',
  'admin_update_request_status',
]);

const CATALOG_DISCOVERY_TOOL_NAMES = new Set([
  'search_services',
  'get_service_details',
  'recommend_service',
]);

const PUBLIC_DISCOVERY_TOOL_NAMES = new Set([
  ...CATALOG_DISCOVERY_TOOL_NAMES,
  'find_technicians',
  'get_technician_reviews',
  'check_technician_availability',
]);

const ADMIN_STATUS_TRANSITIONS = {
  PENDING: ['MATCHING', 'CANCELLED'],
  MATCHING: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['ACCEPTED', 'MATCHING', 'CANCELLED'],
  ACCEPTED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

/**
 * Gemini native Function Calling declarations.
 */
const GEMINI_TOOL_DECLARATIONS = [
  {
    name: 'search_services',
    description: 'Search FixIt service categories and repair services by keyword or category name.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Search keyword such as AC, laptop, plumbing, pipe leak, wiring, washing machine, painting.',
        },
        categoryName: {
          type: 'STRING',
          description: 'Optional category name filter (Electronics, HVAC, Plumbing, Electrical, Appliances, Painting).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_service_details',
    description: 'Get full details and base pricing for a specific service by serviceId or serviceName.',
    parameters: {
      type: 'OBJECT',
      properties: {
        serviceId: { type: 'STRING', description: 'UUID of the service' },
        serviceName: { type: 'STRING', description: 'Exact or partial service name' },
      },
    },
  },
  {
    name: 'recommend_service',
    description: 'Analyze a customer natural-language household or appliance problem description and recommend matching FixIt categories and services.',
    parameters: {
      type: 'OBJECT',
      properties: {
        problemDescription: {
          type: 'STRING',
          description: 'Natural language description of the repair or maintenance issue.',
        },
      },
      required: ['problemDescription'],
    },
  },
  {
    name: 'find_technicians',
    description: 'Find verified (APPROVED) FixIt technicians filtered optionally by service, service name, or city.',
    parameters: {
      type: 'OBJECT',
      properties: {
        serviceId: { type: 'STRING', description: 'UUID of the service' },
        serviceName: { type: 'STRING', description: 'Service name to match technicians for' },
        city: { type: 'STRING', description: 'City name to check local technician coverage' },
        limit: { type: 'INTEGER', description: 'Maximum number of technicians to return (1-10)' },
      },
    },
  },
  {
    name: 'get_technician_reviews',
    description: 'Fetch public customer ratings and reviews for a specific technician.',
    parameters: {
      type: 'OBJECT',
      properties: {
        technicianUserId: { type: 'STRING', description: 'Technician User UUID' },
        technicianProfileId: { type: 'STRING', description: 'TechnicianProfile UUID' },
        technicianName: { type: 'STRING', description: 'Technician full or partial name' },
        limit: { type: 'INTEGER', description: 'Number of reviews to return (1-10)' },
      },
    },
  },
  {
    name: 'collect_booking_details',
    description: 'Save and validate conversational booking wizard details (service, title, description, priority, scheduledAt, address, city, state, zipCode). Stages a confirmation card once all required fields are complete.',
    parameters: {
      type: 'OBJECT',
      properties: {
        serviceId: { type: 'STRING', description: 'UUID of the chosen service' },
        serviceName: { type: 'STRING', description: 'Name of the chosen service if UUID is not yet known' },
        title: { type: 'STRING', description: 'Short problem title (minimum 5 characters)' },
        description: { type: 'STRING', description: 'Detailed problem description (minimum 10 characters)' },
        priority: { type: 'INTEGER', description: '0 = Normal, 1 = High, 2 = Urgent' },
        scheduledAt: { type: 'STRING', description: 'Optional preferred ISO 8601 date/time string' },
        address: { type: 'STRING', description: 'Street / flat / house address (minimum 5 characters)' },
        city: { type: 'STRING', description: 'City name' },
        state: { type: 'STRING', description: 'State name' },
        zipCode: { type: 'STRING', description: 'PIN / postal code (4-10 characters)' },
        country: { type: 'STRING', description: 'Country (defaults to India)' },
      },
    },
  },
  {
    name: 'check_technician_availability',
    description: 'Check real-time ONLINE and APPROVED technician availability for a service and city.',
    parameters: {
      type: 'OBJECT',
      properties: {
        serviceId: { type: 'STRING', description: 'UUID of the service' },
        serviceName: { type: 'STRING', description: 'Name of the service' },
        city: { type: 'STRING', description: 'City to check technician availability in' },
      },
    },
  },
  {
    name: 'create_service_request',
    description: 'Create the service request using the existing FixIt booking & auto-matching pipeline. Requires all booking details collected AND explicit customer confirmation after summary presentation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        confirmed: {
          type: 'BOOLEAN',
          description: 'Must be true only after the customer has reviewed the complete summary and explicitly confirmed.',
        },
      },
      required: ['confirmed'],
    },
  },
  {
    name: 'get_my_requests',
    description: 'Get the authenticated customer service requests, optionally filtered by status or search text.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: {
          type: 'STRING',
          description: 'Optional status filter: PENDING, MATCHING, ASSIGNED, ACCEPTED, IN_PROGRESS, COMPLETED, CANCELLED',
        },
        search: { type: 'STRING', description: 'Optional keyword search on request title or description' },
        limit: { type: 'INTEGER', description: 'Number of requests to return (1-20)' },
      },
    },
  },
  {
    name: 'get_request_details',
    description: 'Get full details, timeline, technician info, and payment status for one of the customer own service requests.',
    parameters: {
      type: 'OBJECT',
      properties: {
        requestId: { type: 'STRING', description: 'UUID of the service request' },
      },
      required: ['requestId'],
    },
  },
  {
    name: 'cancel_service_request',
    description: 'Stage or execute cancellation of an eligible customer service request (only PENDING, MATCHING, or ASSIGNED). Requires explicit user confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        requestId: { type: 'STRING', description: 'UUID of the service request to cancel' },
        cancelReason: { type: 'STRING', description: 'Customer reason for cancellation' },
        confirmed: {
          type: 'BOOLEAN',
          description: 'True only after customer explicitly confirmed cancellation summary.',
        },
      },
      required: ['requestId', 'cancelReason'],
    },
  },
  {
    name: 'get_payment_history',
    description: 'Get the authenticated customer payment transaction history and receipts.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: { type: 'STRING', description: 'Optional filter: ALL, PENDING, PAID, FAILED, REFUNDED' },
        limit: { type: 'INTEGER', description: 'Max records to return (1-20)' },
      },
    },
  },
  {
    name: 'get_payment_status',
    description: 'Check payment status and Razorpay guidance for a specific customer service request.',
    parameters: {
      type: 'OBJECT',
      properties: {
        requestId: { type: 'STRING', description: 'UUID of the service request' },
      },
      required: ['requestId'],
    },
  },
  // ── 6. Technician Operations ──
  {
    name: 'get_technician_profile',
    description: 'Get the authenticated technician profile, KYC verification status, availability status, rating, registered services, and service cities.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'get_available_jobs',
    description: 'Fetch available pending service requests / job offers currently open for the authenticated technician, optionally filtered by keyword or city.',
    parameters: {
      type: 'OBJECT',
      properties: {
        search: { type: 'STRING', description: 'Optional keyword filter matching job title, description, or service name' },
        city: { type: 'STRING', description: 'Optional city filter' },
        limit: { type: 'INTEGER', description: 'Maximum job offers to return (1-20)' },
      },
    },
  },
  {
    name: 'get_my_jobs',
    description: 'Fetch the authenticated technician assigned active jobs (ACCEPTED/IN_PROGRESS) or completed/rejected job history.',
    parameters: {
      type: 'OBJECT',
      properties: {
        scope: { type: 'STRING', description: 'Filter scope: assigned, history, or all' },
        limit: { type: 'INTEGER', description: 'Maximum jobs to return (1-20)' },
      },
    },
  },
  {
    name: 'update_technician_availability',
    description: 'Stage or execute toggling the authenticated technician availability between ONLINE and OFFLINE. Requires explicit confirmation before applying.',
    parameters: {
      type: 'OBJECT',
      properties: {
        availability: { type: 'STRING', description: 'Target availability: ONLINE or OFFLINE' },
        confirmed: { type: 'BOOLEAN', description: 'True only after technician explicitly confirmed the staged summary card.' },
      },
      required: ['availability'],
    },
  },
  {
    name: 'respond_to_job_request',
    description: 'Stage or execute ACCEPT or REJECT on a pending available job request for the authenticated technician. Requires explicit confirmation before executing.',
    parameters: {
      type: 'OBJECT',
      properties: {
        requestId: { type: 'STRING', description: 'UUID of the pending service request' },
        decision: { type: 'STRING', description: 'ACCEPT or REJECT' },
        confirmed: { type: 'BOOLEAN', description: 'True only after technician explicitly confirmed the action.' },
      },
      required: ['requestId', 'decision'],
    },
  },
  {
    name: 'update_job_status',
    description: 'Stage or execute updating an assigned technician job status to IN_PROGRESS or COMPLETED. Requires explicit confirmation before executing.',
    parameters: {
      type: 'OBJECT',
      properties: {
        requestId: { type: 'STRING', description: 'UUID of the assigned service request' },
        status: { type: 'STRING', description: 'Next job status: IN_PROGRESS or COMPLETED' },
        confirmed: { type: 'BOOLEAN', description: 'True only after technician explicitly confirmed the action.' },
      },
      required: ['requestId', 'status'],
    },
  },
  // ── 7. Admin Operations ──
  {
    name: 'admin_get_platform_stats',
    description: 'Get platform-wide request metrics, Razorpay revenue breakdown, and technician verification summary counts.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'admin_list_requests',
    description: 'List or filter service requests across the entire FixIt platform for admin oversight.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: { type: 'STRING', description: 'Optional status filter: PENDING, MATCHING, ASSIGNED, ACCEPTED, IN_PROGRESS, COMPLETED, CANCELLED' },
        search: { type: 'STRING', description: 'Optional keyword search on request title or customer email' },
        limit: { type: 'INTEGER', description: 'Maximum requests to return (1-20)' },
      },
    },
  },
  {
    name: 'admin_list_technicians',
    description: 'List technicians across FixIt filtered optionally by KYC verificationStatus (PENDING, APPROVED, REJECTED), availability, or city.',
    parameters: {
      type: 'OBJECT',
      properties: {
        verificationStatus: { type: 'STRING', description: 'Optional filter: PENDING, APPROVED, or REJECTED' },
        availability: { type: 'STRING', description: 'Optional filter: ONLINE, OFFLINE, or BUSY' },
        city: { type: 'STRING', description: 'Optional city filter' },
        limit: { type: 'INTEGER', description: 'Maximum technicians to return (1-20)' },
      },
    },
  },
  {
    name: 'admin_get_payments',
    description: 'List platform payment transactions filtered optionally by status or requestId.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: { type: 'STRING', description: 'Optional filter: ALL, PENDING, PAID, FAILED, REFUNDED' },
        requestId: { type: 'STRING', description: 'Optional Service Request UUID' },
        limit: { type: 'INTEGER', description: 'Maximum payments to return (1-20)' },
      },
    },
  },
  {
    name: 'admin_get_activity_logs',
    description: 'Fetch recent platform audit activity logs for admin review.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'Optional action keyword filter' },
        entity: { type: 'STRING', description: 'Optional entity filter (e.g. ServiceRequest, TechnicianProfile)' },
        limit: { type: 'INTEGER', description: 'Maximum audit logs to return (1-20)' },
      },
    },
  },
  {
    name: 'admin_verify_technician',
    description: 'Stage or execute APPROVING or REJECTING a technician KYC verification profile. Requires explicit admin confirmation before executing.',
    parameters: {
      type: 'OBJECT',
      properties: {
        technicianProfileId: { type: 'STRING', description: 'UUID of the TechnicianProfile to verify' },
        verificationStatus: { type: 'STRING', description: 'APPROVED or REJECTED' },
        confirmed: { type: 'BOOLEAN', description: 'True only after admin explicitly confirmed the KYC card.' },
      },
      required: ['technicianProfileId', 'verificationStatus'],
    },
  },
  {
    name: 'admin_update_request_status',
    description: 'Stage or execute transitioning a service request status across FixIt workflow rules. Requires explicit admin confirmation before executing.',
    parameters: {
      type: 'OBJECT',
      properties: {
        requestId: { type: 'STRING', description: 'UUID of the service request' },
        status: { type: 'STRING', description: 'Target status: MATCHING, ASSIGNED, ACCEPTED, IN_PROGRESS, COMPLETED, or CANCELLED' },
        confirmed: { type: 'BOOLEAN', description: 'True only after admin explicitly confirmed the status change.' },
      },
      required: ['requestId', 'status'],
    },
  },
];

function getToolDeclarationsForRole(role) {
  if (role === 'CUSTOMER') {
    return GEMINI_TOOL_DECLARATIONS.filter(
      (d) => PUBLIC_DISCOVERY_TOOL_NAMES.has(d.name) || CUSTOMER_ONLY_TOOLS.has(d.name)
    );
  }
  if (role === 'TECHNICIAN') {
    return GEMINI_TOOL_DECLARATIONS.filter(
      (d) => CATALOG_DISCOVERY_TOOL_NAMES.has(d.name) || TECHNICIAN_ONLY_TOOLS.has(d.name)
    );
  }
  if (role === 'ADMIN') {
    return GEMINI_TOOL_DECLARATIONS.filter(
      (d) => PUBLIC_DISCOVERY_TOOL_NAMES.has(d.name) || ADMIN_ONLY_TOOLS.has(d.name)
    );
  }
  // Guest users receive only public discovery tools
  return GEMINI_TOOL_DECLARATIONS.filter((d) => PUBLIC_DISCOVERY_TOOL_NAMES.has(d.name));
}

// ── Helpers ──

function sanitizePublicTechnician(tech) {
  return {
    technicianProfileId: tech.id,
    userId: tech.userId || tech.user?.id,
    name: `${tech.user?.firstName || ''} ${tech.user?.lastName || ''}`.trim() || 'Verified Technician',
    bio: tech.bio || null,
    experienceYears: tech.experienceYears ?? 0,
    availability: tech.availability,
    verificationStatus: tech.verificationStatus,
    averageRating: Number((tech.averageRating || 0).toFixed(1)),
    totalReviews: tech.totalReviews || 0,
    totalJobsCompleted: tech.totalJobsCompleted || 0,
    services: (tech.technicianServices || [])
      .map((ts) => ts.service?.name)
      .filter(Boolean),
    serviceAreas: (tech.serviceAreas || []).map((a) => ({
      city: a.city,
      state: a.state,
    })),
  };
}

function formatServiceSummary(svc) {
  return {
    id: svc.id,
    name: svc.name,
    slug: svc.slug,
    description: svc.description || null,
    basePrice: svc.basePrice ?? 499,
    currency: 'INR',
    categoryId: svc.category?.id || svc.categoryId,
    categoryName: svc.category?.name || null,
  };
}

async function resolveServiceByIdOrName({ serviceId, serviceName }) {
  if (serviceId) {
    try {
      const svc = await serviceService.getServiceById(serviceId);
      if (svc && svc.isActive !== false) return svc;
    } catch {
      return null;
    }
  }
  if (serviceName) {
    const cleanName = serviceName.trim().toLowerCase();
    const allRes = await serviceService.getAllServices({ limit: 100 });
    const allServices = allRes.data || [];

    const exact = allServices.find((s) => s.name.toLowerCase() === cleanName);
    if (exact) return exact;

    const partial = allServices.find(
      (s) => s.name.toLowerCase().includes(cleanName) || cleanName.includes(s.name.toLowerCase())
    );
    if (partial) return partial;

    const searched = await serviceService.searchServices(serviceName.trim());
    if (searched.length > 0) return searched[0];
  }
  return null;
}

const SYMPTOM_SYNONYMS = {
  ac: ['air conditioning', 'hvac', 'cooling', 'split', 'window', 'ac'],
  cooling: ['ac', 'hvac', 'refrigerator', 'fridge', 'compressor'],
  fridge: ['refrigerator', 'cooling', 'compressor', 'thermostat'],
  refrigerator: ['fridge', 'cooling', 'compressor'],
  leak: ['plumbing', 'pipe', 'water', 'leakage', 'seepage', 'waterproofing'],
  pipe: ['plumbing', 'leak', 'drain'],
  sink: ['drain', 'plumbing', 'clog'],
  clog: ['drain', 'plumbing'],
  wire: ['wiring', 'electrical', 'circuit', 'socket', 'short circuit'],
  socket: ['wiring', 'electrical', 'circuit'],
  switch: ['wiring', 'electrical'],
  fan: ['ceiling', 'exhaust', 'electrical', 'fan'],
  laptop: ['electronics', 'screen', 'keyboard', 'motherboard'],
  phone: ['electronics', 'screen', 'display'],
  tv: ['electronics', 'led', 'lcd', 'smart tv'],
  washing: ['washing machine', 'appliances'],
  paint: ['painting', 'wall', 'interior', 'exterior', 'waterproofing', 'damp'],
  wall: ['painting', 'waterproofing', 'damp'],
};

async function matchServicesToText(text) {
  const [categories, servicesRes] = await Promise.all([
    serviceService.getAllCategories(),
    serviceService.getAllServices({ limit: 100 }),
  ]);
  const services = servicesRes.data || [];
  const lower = text.toLowerCase();
  const rawTokens = lower.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
  const expandedTokens = new Set(rawTokens);
  for (const token of rawTokens) {
    if (SYMPTOM_SYNONYMS[token]) {
      SYMPTOM_SYNONYMS[token].forEach((syn) => expandedTokens.add(syn));
    }
  }

  const scored = services.map((svc) => {
    const haystack = `${svc.name} ${svc.description || ''} ${svc.category?.name || ''} ${svc.category?.description || ''}`.toLowerCase();
    let score = 0;
    if (haystack.includes(lower)) score += 10;
    for (const token of expandedTokens) {
      if (svc.name.toLowerCase().includes(token)) score += 4;
      else if (haystack.includes(token)) score += 2;
    }
    return { service: svc, score };
  });

  const matches = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((item) => formatServiceSummary(item.service));

  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name, description: c.description })),
    matches,
    allServices: matches.length === 0 ? services.slice(0, 12).map(formatServiceSummary) : undefined,
  };
}

function buildBookingValidationState(draft, contextAttachments = []) {
  const mergedImages = [
    ...(Array.isArray(draft.imageUrls) ? draft.imageUrls : []),
    ...contextAttachments,
  ].slice(0, 5);

  const candidate = {
    serviceId: draft.serviceId || '',
    title: draft.title || '',
    description: draft.description || '',
    priority: draft.priority ?? 0,
    scheduledAt: draft.scheduledAt || null,
    location: {
      address: draft.location?.address || '',
      city: draft.location?.city || '',
      state: draft.location?.state || '',
      zipCode: draft.location?.zipCode || '',
      country: draft.location?.country || 'India',
    },
    imageUrls: mergedImages,
  };

  const missingFields = [];
  if (!candidate.serviceId) missingFields.push('service');
  if (!candidate.title || candidate.title.trim().length < 5) missingFields.push('title (at least 5 characters)');
  if (!candidate.description || candidate.description.trim().length < 10) missingFields.push('description (at least 10 characters)');
  if (!candidate.location.address || candidate.location.address.trim().length < 5) missingFields.push('street address (at least 5 characters)');
  if (!candidate.location.city || !candidate.location.city.trim()) missingFields.push('city');
  if (!candidate.location.state || !candidate.location.state.trim()) missingFields.push('state');
  if (!candidate.location.zipCode || candidate.location.zipCode.trim().length < 4) missingFields.push('PIN/ZIP code (4-10 characters)');

  const parsed = createRequestSchema.safeParse(candidate);
  const validationErrors = parsed.success
    ? []
    : parsed.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));

  return {
    readyForConfirmation: parsed.success && missingFields.length === 0,
    missingFields,
    validationErrors,
    validatedPayload: parsed.success ? parsed.data : null,
  };
}

function buildBookingConfirmationCard(draft, validatedPayload) {
  return {
    actionId: uuidv4(),
    type: 'CREATE_SERVICE_REQUEST',
    title: 'Confirm Service Booking',
    status: 'PENDING_CONFIRMATION',
    payload: validatedPayload,
    summary: {
      serviceId: validatedPayload.serviceId,
      serviceName: draft.serviceName || 'Selected Service',
      categoryName: draft.categoryName || null,
      estimatedPrice: draft.basePrice ?? 499,
      currency: 'INR',
      title: validatedPayload.title,
      description: validatedPayload.description,
      priority: validatedPayload.priority,
      priorityLabel: PRIORITY_LABELS[validatedPayload.priority] || 'Normal',
      scheduledAt: validatedPayload.scheduledAt || null,
      location: validatedPayload.location,
      imageCount: validatedPayload.imageUrls?.length || 0,
    },
  };
}

function buildConfirmationCard(type, title, payload, summary) {
  return {
    actionId: uuidv4(),
    type,
    title,
    status: 'PENDING_CONFIRMATION',
    payload,
    summary,
  };
}

function buildCancellationConfirmationCard(reqRecord, cancelReason) {
  return buildConfirmationCard(
    'CANCEL_SERVICE_REQUEST',
    'Confirm Request Cancellation',
    {
      requestId: reqRecord.id,
      cancelReason,
    },
    {
      requestId: reqRecord.id,
      requestTitle: reqRecord.title,
      serviceName: reqRecord.service?.name || 'Service Request',
      currentStatus: reqRecord.status,
      city: reqRecord.location?.city || null,
      cancelReason,
    }
  );
}

function formatTechnicianAssignment(assignment, { includeCustomer = false } = {}) {
  const req = assignment.request || {};
  return {
    assignmentId: assignment.id,
    assignmentStatus: assignment.status,
    requestId: req.id,
    title: req.title,
    description: req.description,
    requestStatus: req.status,
    priority: req.priority,
    priorityLabel: PRIORITY_LABELS[req.priority] || 'Normal',
    serviceName: req.service?.name || null,
    categoryName: req.service?.category?.name || null,
    basePrice: req.service?.basePrice ?? 499,
    currency: 'INR',
    location: req.location
      ? {
          address: req.location.address,
          city: req.location.city,
          state: req.location.state,
          zipCode: req.location.zipCode,
        }
      : null,
    ...(includeCustomer && req.customer
      ? {
          customerFirstName: req.customer.firstName || 'Customer',
        }
      : {}),
    scheduledAt: req.scheduledAt || null,
    assignedAt: assignment.assignedAt,
    createdAt: req.createdAt || null,
  };
}

async function logAiAction(userId, action, entity, entityId, details) {
  await activityLogRepository
    .create({
      userId,
      action,
      entity,
      entityId,
      details: { via: 'FixItAI', ...details },
    })
    .catch(() => {});
}

const ACTION_REQUIRED_ROLE = {
  CREATE_SERVICE_REQUEST: 'CUSTOMER',
  CANCEL_SERVICE_REQUEST: 'CUSTOMER',
  TECHNICIAN_AVAILABILITY: 'TECHNICIAN',
  TECHNICIAN_JOB_RESPONSE: 'TECHNICIAN',
  TECHNICIAN_UPDATE_JOB_STATUS: 'TECHNICIAN',
  ADMIN_VERIFY_TECHNICIAN: 'ADMIN',
  ADMIN_UPDATE_REQUEST_STATUS: 'ADMIN',
};

/**
 * Shared two-phase confirmation gate for all sensitive state-changing actions.
 * Stages a confirmation card on turn 1, and executes only after a prior pending card
 * matches the current request payload AND the user explicitly confirmed.
 */
async function stageOrExecuteConfirmedAction({
  context,
  actionType,
  matchesPriorPayload,
  buildCard,
  confirmed,
  promptMessage,
}) {
  const hasPriorPending =
    context.existingPendingAction?.type === actionType &&
    matchesPriorPayload(context.existingPendingAction.payload || {}) &&
    !context.pendingActionCreatedInCurrentTurn;

  if (!confirmed || !hasPriorPending || !context.userExplicitlyConfirmed) {
    const card = buildCard();
    context.pendingAction = card;
    context.pendingActionCreatedInCurrentTurn = true;
    context.confirmationCard = card;

    return {
      ok: true,
      status: 'PENDING_CONFIRMATION',
      requiresConfirmation: true,
      confirmationCard: card,
      message: promptMessage,
    };
  }

  const result = await executeConfirmedPendingAction(context.existingPendingAction, context.user);
  if (result.ok) {
    context.pendingAction = null;
    context.confirmationCard = null;
    context.executedAction = result;
  }
  return result;
}

/**
 * Execute a confirmed pending action deterministically using existing FixIt services.
 * Never trusts client-supplied payload — executes only the server-stored pendingAction.
 */
async function executeConfirmedPendingAction(pendingAction, user) {
  if (!pendingAction || !pendingAction.type || !pendingAction.payload) {
    return {
      ok: false,
      errorCode: 'NO_PENDING_ACTION',
      message: 'There is no pending action awaiting confirmation.',
    };
  }

  const requiredRole = ACTION_REQUIRED_ROLE[pendingAction.type];
  if (!requiredRole) {
    return {
      ok: false,
      errorCode: 'UNSUPPORTED_ACTION',
      message: 'Unsupported confirmation action type.',
    };
  }

  if (!user || user.role !== requiredRole) {
    return {
      ok: false,
      errorCode: 'FORBIDDEN',
      message: `Only authenticated ${requiredRole} accounts can execute this action.`,
    };
  }

  if (pendingAction.type === 'CREATE_SERVICE_REQUEST') {
    const parsed = createRequestSchema.safeParse(pendingAction.payload);
    if (!parsed.success) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        message: 'Stored booking details failed validation. Please review your booking details.',
        validationErrors: parsed.error.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        })),
      };
    }

    const created = await requestService.createRequest(user.id, parsed.data);
    // Re-read to obtain updated status after _autoMatchTechnicians (e.g. MATCHING)
    let latestRequest = created;
    try {
      latestRequest = await requestService.getRequestById(created.id, user.id, 'CUSTOMER');
    } catch {
      // keep created object
    }

    await logAiAction(user.id, 'AI_CREATE_REQUEST', 'ServiceRequest', latestRequest.id, {
      serviceId: parsed.data.serviceId,
      status: latestRequest.status,
    });

    return {
      ok: true,
      status: 'EXECUTED',
      actionType: 'CREATE_SERVICE_REQUEST',
      request: {
        id: latestRequest.id,
        title: latestRequest.title,
        status: latestRequest.status,
        priority: latestRequest.priority,
        priorityLabel: PRIORITY_LABELS[latestRequest.priority] || 'Normal',
        serviceName: latestRequest.service?.name || pendingAction.summary?.serviceName,
        estimatedPrice: latestRequest.service?.basePrice ?? pendingAction.summary?.estimatedPrice ?? 499,
        city: latestRequest.location?.city || parsed.data.location.city,
        matchedTechniciansCount: latestRequest.assignments?.length || 0,
        createdAt: latestRequest.createdAt,
      },
    };
  }

  if (pendingAction.type === 'CANCEL_SERVICE_REQUEST') {
    const { requestId, cancelReason } = pendingAction.payload;
    const cancelled = await requestService.cancelRequest(requestId, user.id, cancelReason);

    await logAiAction(user.id, 'AI_CANCEL_REQUEST', 'ServiceRequest', cancelled.id, {
      cancelReason,
    });

    return {
      ok: true,
      status: 'EXECUTED',
      actionType: 'CANCEL_SERVICE_REQUEST',
      request: {
        id: cancelled.id,
        title: cancelled.title,
        status: cancelled.status,
        cancelledAt: cancelled.cancelledAt,
        cancelReason: cancelled.cancelReason,
      },
    };
  }

  if (pendingAction.type === 'TECHNICIAN_AVAILABILITY') {
    const { availability } = pendingAction.payload;
    const updatedProfile = await technicianService.setAvailability(user.id, availability);

    await logAiAction(user.id, 'AI_TECH_AVAILABILITY', 'TechnicianProfile', updatedProfile.id, {
      availability: updatedProfile.availability,
    });

    return {
      ok: true,
      status: 'EXECUTED',
      actionType: 'TECHNICIAN_AVAILABILITY',
      profile: {
        id: updatedProfile.id,
        availability: updatedProfile.availability,
        verificationStatus: updatedProfile.verificationStatus,
      },
    };
  }

  if (pendingAction.type === 'TECHNICIAN_JOB_RESPONSE') {
    const { requestId, decision } = pendingAction.payload;
    if (decision === 'ACCEPT') {
      const acceptedReq = await technicianService.acceptRequest(user.id, requestId);
      await logAiAction(user.id, 'AI_TECH_ACCEPT_JOB', 'ServiceRequest', requestId, { decision });
      return {
        ok: true,
        status: 'EXECUTED',
        actionType: 'TECHNICIAN_JOB_RESPONSE',
        decision,
        request: {
          id: acceptedReq.id,
          title: acceptedReq.title,
          status: 'ACCEPTED',
        },
      };
    }

    await technicianService.rejectRequest(user.id, requestId);
    await logAiAction(user.id, 'AI_TECH_REJECT_JOB', 'ServiceRequest', requestId, { decision });
    return {
      ok: true,
      status: 'EXECUTED',
      actionType: 'TECHNICIAN_JOB_RESPONSE',
      decision,
      request: {
        id: requestId,
        title: pendingAction.summary?.requestTitle || 'Service Request',
        status: 'REJECTED',
      },
    };
  }

  if (pendingAction.type === 'TECHNICIAN_UPDATE_JOB_STATUS') {
    const { requestId, status } = pendingAction.payload;
    const updated = await technicianService.updateJobStatus(user.id, requestId, status);

    await logAiAction(user.id, 'AI_TECH_UPDATE_JOB_STATUS', 'ServiceRequest', requestId, { status });

    return {
      ok: true,
      status: 'EXECUTED',
      actionType: 'TECHNICIAN_UPDATE_JOB_STATUS',
      request: {
        id: updated.id,
        title: updated.title,
        status: updated.status,
        completedAt: updated.completedAt || null,
      },
    };
  }

  if (pendingAction.type === 'ADMIN_VERIFY_TECHNICIAN') {
    const { technicianProfileId, verificationStatus } = pendingAction.payload;
    const updatedProfile = await technicianService.verifyTechnician(
      technicianProfileId,
      verificationStatus
    );

    await logAiAction(user.id, 'AI_ADMIN_VERIFY_TECHNICIAN', 'TechnicianProfile', technicianProfileId, {
      verificationStatus,
    });

    return {
      ok: true,
      status: 'EXECUTED',
      actionType: 'ADMIN_VERIFY_TECHNICIAN',
      profile: {
        id: updatedProfile.id || technicianProfileId,
        name:
          `${updatedProfile.user?.firstName || ''} ${updatedProfile.user?.lastName || ''}`.trim() ||
          pendingAction.summary?.technicianName,
        verificationStatus: updatedProfile.verificationStatus,
      },
    };
  }

  if (pendingAction.type === 'ADMIN_UPDATE_REQUEST_STATUS') {
    const { requestId, status } = pendingAction.payload;
    const updated = await requestService.updateStatus(requestId, status, user.id, 'ADMIN');

    await logAiAction(user.id, 'AI_ADMIN_UPDATE_REQUEST_STATUS', 'ServiceRequest', requestId, { status });

    return {
      ok: true,
      status: 'EXECUTED',
      actionType: 'ADMIN_UPDATE_REQUEST_STATUS',
      request: {
        id: updated.id,
        title: updated.title,
        status: updated.status,
      },
    };
  }

  return {
    ok: false,
    errorCode: 'UNSUPPORTED_ACTION',
    message: 'Unsupported confirmation action type.',
  };
}

const ROLE_TOOL_RULES = [
  {
    toolSet: CUSTOMER_ONLY_TOOLS,
    allowedRole: 'CUSTOMER',
    authMessage:
      'Authentication required. Please sign in or create a Customer account to perform bookings, view requests, cancel requests, or check payments.',
    forbiddenMessage:
      'Only Customer accounts can perform customer booking, request, or payment operations.',
  },
  {
    toolSet: TECHNICIAN_ONLY_TOOLS,
    allowedRole: 'TECHNICIAN',
    authMessage: 'Please sign in with a Technician account to access technician jobs and profile tools.',
    forbiddenMessage: 'Only Technician accounts can access technician job operations.',
  },
  {
    toolSet: ADMIN_ONLY_TOOLS,
    allowedRole: 'ADMIN',
    authMessage: 'Please sign in with an Admin account to access platform management tools.',
    forbiddenMessage: 'Only Admin accounts can access platform administration tools.',
  },
];

/**
 * Tool dispatcher with strict Zod validation, RBAC enforcement, and real service calls.
 */
async function executeToolCall(toolName, rawArgs, context) {
  const schema = TOOL_SCHEMAS[toolName];
  if (!schema) {
    return {
      ok: false,
      errorCode: 'UNKNOWN_TOOL',
      message: `Tool "${toolName}" is not registered.`,
    };
  }

  const parsedArgs = schema.safeParse(rawArgs || {});
  if (!parsedArgs.success) {
    return {
      ok: false,
      errorCode: 'INVALID_TOOL_ARGUMENTS',
      message: 'Tool arguments failed validation.',
      validationErrors: parsedArgs.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    };
  }

  const args = parsedArgs.data;

  // Enforce Auth & strict per-role RBAC before any database query or mutation
  for (const rule of ROLE_TOOL_RULES) {
    if (rule.toolSet.has(toolName)) {
      if (!context.user?.id) {
        context.requiresAuth = true;
        return {
          ok: false,
          errorCode: 'AUTH_REQUIRED',
          requiresAuth: true,
          message: rule.authMessage,
        };
      }
      if (context.user.role !== rule.allowedRole) {
        return {
          ok: false,
          errorCode: 'FORBIDDEN',
          message: rule.forbiddenMessage,
        };
      }
    }
  }

  try {
    switch (toolName) {
      // ── 1. Service Discovery ──
      case 'search_services': {
        let services = await serviceService.searchServices(args.query);
        if (!services || services.length === 0) {
          const fallback = await matchServicesToText(args.query);
          services = fallback.matches;
          return {
            ok: true,
            count: services.length,
            services,
            categories: fallback.categories,
          };
        }
        if (args.categoryName) {
          const catLower = args.categoryName.toLowerCase();
          const filtered = services.filter((s) =>
            s.category?.name?.toLowerCase().includes(catLower)
          );
          if (filtered.length > 0) services = filtered;
        }
        return {
          ok: true,
          count: services.length,
          services: services.map(formatServiceSummary),
        };
      }

      case 'get_service_details': {
        const svc = await resolveServiceByIdOrName(args);
        if (!svc) {
          return {
            ok: false,
            errorCode: 'SERVICE_NOT_FOUND',
            message: 'No matching active service was found in the catalog.',
          };
        }
        const detailed = await serviceService.getServiceById(svc.id);
        return {
          ok: true,
          service: {
            ...formatServiceSummary(detailed),
            activeRequestsCount: detailed._count?.serviceRequests ?? 0,
            registeredTechniciansCount: detailed._count?.technicianServices ?? 0,
          },
        };
      }

      case 'recommend_service': {
        const result = await matchServicesToText(args.problemDescription);
        return {
          ok: true,
          recommendedServices: result.matches,
          availableCategories: result.categories,
          fallbackCatalogSample: result.allServices,
        };
      }

      // ── 2. Technician Discovery ──
      case 'find_technicians': {
        let resolvedServiceId = args.serviceId;
        if (!resolvedServiceId && args.serviceName) {
          const svc = await resolveServiceByIdOrName({ serviceName: args.serviceName });
          if (svc) resolvedServiceId = svc.id;
        }

        const result = await technicianService.getAllTechnicians({
          verificationStatus: 'APPROVED',
          serviceId: resolvedServiceId,
          city: args.city,
          sortBy: 'averageRating',
          sortOrder: 'desc',
          limit: args.limit,
        });

        const technicians = (result.data || []).map(sanitizePublicTechnician);
        return {
          ok: true,
          count: technicians.length,
          totalMatching: result.totalItems || technicians.length,
          filtersApplied: {
            serviceId: resolvedServiceId || null,
            city: args.city || null,
            verificationStatus: 'APPROVED',
          },
          technicians,
        };
      }

      case 'get_technician_reviews': {
        let subjectUserId = args.technicianUserId;

        if (!subjectUserId && args.technicianProfileId) {
          const profile = await technicianRepository.findProfileById(args.technicianProfileId);
          if (profile) subjectUserId = profile.userId;
        }

        if (!subjectUserId && args.technicianName) {
          const allTechs = await technicianService.getAllTechnicians({
            verificationStatus: 'APPROVED',
            limit: 50,
          });
          const targetName = args.technicianName.trim().toLowerCase();
          const matchedTech = (allTechs.data || []).find((t) => {
            const fullName = `${t.user?.firstName || ''} ${t.user?.lastName || ''}`.trim().toLowerCase();
            return fullName.includes(targetName);
          });
          if (matchedTech) subjectUserId = matchedTech.userId || matchedTech.user?.id;
        }

        if (!subjectUserId) {
          return {
            ok: false,
            errorCode: 'TECHNICIAN_NOT_FOUND',
            message: 'Could not find a verified technician matching that identifier or name.',
          };
        }

        const [reviewsRes, profile] = await Promise.all([
          reviewService.getTechnicianReviews(subjectUserId, { limit: args.limit }),
          technicianRepository.findProfile(subjectUserId).catch(() => null),
        ]);

        return {
          ok: true,
          technician: profile ? sanitizePublicTechnician(profile) : { userId: subjectUserId },
          totalReviews: reviewsRes.totalItems || 0,
          reviews: (reviewsRes.data || []).map((r) => ({
            rating: r.rating,
            comment: r.comment,
            serviceName: r.request?.service?.name || null,
            customerFirstName: r.author?.firstName || 'Customer',
            createdAt: r.createdAt,
          })),
        };
      }

      case 'check_technician_availability': {
        let resolvedService = null;
        if (args.serviceId || args.serviceName) {
          resolvedService = await resolveServiceByIdOrName(args);
        }

        const onlineExact = resolvedService
          ? await technicianRepository.findSuitableTechnicians(resolvedService.id, args.city)
          : [];

        const approvedResult = await technicianService.getAllTechnicians({
          verificationStatus: 'APPROVED',
          serviceId: resolvedService?.id,
          city: args.city,
          limit: 10,
        });

        const approvedList = approvedResult.data || [];
        const onlineCount = onlineExact.length > 0
          ? onlineExact.length
          : approvedList.filter((t) => t.availability === 'ONLINE').length;
        const busyCount = approvedList.filter((t) => t.availability === 'BUSY').length;

        return {
          ok: true,
          service: resolvedService ? formatServiceSummary(resolvedService) : null,
          city: args.city || null,
          onlineExactMatchCount: onlineCount,
          totalApprovedMatchingCount: approvedList.length,
          busyCount,
          autoDispatchAvailable: approvedList.length > 0,
          availableTechnicians: (onlineExact.length > 0 ? onlineExact : approvedList)
            .slice(0, 5)
            .map(sanitizePublicTechnician),
        };
      }

      // ── 3. Booking Assistance ──
      case 'collect_booking_details': {
        const draft = {
          ...(context.bookingDraft || {}),
          location: { ...(context.bookingDraft?.location || {}) },
        };

        if (args.serviceId || args.serviceName) {
          const svc = await resolveServiceByIdOrName({
            serviceId: args.serviceId,
            serviceName: args.serviceName,
          });
          if (!svc) {
            return {
              ok: false,
              errorCode: 'SERVICE_NOT_FOUND',
              message: 'Requested service was not found in the active FixIt catalog. Use search_services or recommend_service first.',
            };
          }
          draft.serviceId = svc.id;
          draft.serviceName = svc.name;
          draft.categoryName = svc.category?.name || null;
          draft.basePrice = svc.basePrice ?? 499;
        }

        if (args.title !== undefined) draft.title = args.title;
        if (args.description !== undefined) draft.description = args.description;
        if (args.priority !== undefined) draft.priority = Number(args.priority);
        if (args.scheduledAt !== undefined) {
          if (args.scheduledAt === null || args.scheduledAt === '') {
            draft.scheduledAt = null;
          } else {
            const parsedDate = new Date(args.scheduledAt);
            if (Number.isNaN(parsedDate.getTime())) {
              return {
                ok: false,
                errorCode: 'INVALID_DATE',
                message: 'scheduledAt must be a valid date/time (e.g. ISO 8601 format). Please ask the customer for a valid date/time.',
              };
            }
            draft.scheduledAt = parsedDate.toISOString();
          }
        }

        if (args.address !== undefined) draft.location.address = args.address;
        if (args.city !== undefined) draft.location.city = args.city;
        if (args.state !== undefined) draft.location.state = args.state;
        if (args.zipCode !== undefined) draft.location.zipCode = args.zipCode;
        if (args.country !== undefined) draft.location.country = args.country;
        if (args.imageUrls !== undefined) draft.imageUrls = args.imageUrls;

        context.bookingDraft = draft;

        const stateCheck = buildBookingValidationState(draft, context.attachments || []);
        if (stateCheck.readyForConfirmation) {
          const card = buildBookingConfirmationCard(draft, stateCheck.validatedPayload);
          context.pendingAction = card;
          context.pendingActionCreatedInCurrentTurn = true;
          context.confirmationCard = card;

          return {
            ok: true,
            status: 'PENDING_CONFIRMATION',
            readyForConfirmation: true,
            missingFields: [],
            confirmationCard: card,
            message: 'All booking details are validated and ready. Present the summary and ask the customer to explicitly confirm before creating the request.',
          };
        }

        return {
          ok: true,
          status: 'COLLECTING_DETAILS',
          readyForConfirmation: false,
          draft: {
            serviceName: draft.serviceName || null,
            estimatedPrice: draft.basePrice ?? null,
            title: draft.title || null,
            description: draft.description || null,
            priority: draft.priority ?? 0,
            scheduledAt: draft.scheduledAt || null,
            location: draft.location,
          },
          missingFields: stateCheck.missingFields,
          validationErrors: stateCheck.validationErrors,
        };
      }

      case 'create_service_request': {
        const draft = context.bookingDraft || {};
        const stateCheck = buildBookingValidationState(draft, context.attachments || []);

        if (!stateCheck.readyForConfirmation) {
          return {
            ok: false,
            errorCode: 'INCOMPLETE_BOOKING_DETAILS',
            readyForConfirmation: false,
            missingFields: stateCheck.missingFields,
            validationErrors: stateCheck.validationErrors,
            message: `Cannot create booking yet. Missing or invalid fields: ${stateCheck.missingFields.join(', ')}.`,
          };
        }

        // Enforce two-phase human approval:
        // 1) A pending booking confirmation card must already exist from a PRIOR turn
        // 2) The LLM must pass confirmed=true AND user must have confirmed in this turn
        const hasPriorPendingBooking =
          context.existingPendingAction?.type === 'CREATE_SERVICE_REQUEST' &&
          !context.pendingActionCreatedInCurrentTurn;

        if (!args.confirmed || !hasPriorPendingBooking || !context.userExplicitlyConfirmed) {
          const card =
            context.existingPendingAction?.type === 'CREATE_SERVICE_REQUEST'
              ? context.existingPendingAction
              : buildBookingConfirmationCard(draft, stateCheck.validatedPayload);

          context.pendingAction = card;
          context.pendingActionCreatedInCurrentTurn = true;
          context.confirmationCard = card;

          return {
            ok: true,
            status: 'PENDING_CONFIRMATION',
            requiresConfirmation: true,
            confirmationCard: card,
            message: 'Human approval required: present the booking summary and wait for explicit customer confirmation before creating the service request.',
          };
        }

        const result = await executeConfirmedPendingAction(context.existingPendingAction, context.user);
        if (result.ok) {
          context.bookingDraft = null;
          context.pendingAction = null;
          context.confirmationCard = null;
          context.executedAction = result;
        }
        return result;
      }

      // ── 4. Request Management ──
      case 'get_my_requests': {
        const res = await requestService.getMyRequests(context.user.id, {
          page: 1,
          limit: args.limit,
          status: args.status,
          search: args.search,
        });

        return {
          ok: true,
          totalItems: res.totalItems || 0,
          requests: (res.data || []).map((r) => {
            const acceptedTech = r.assignments?.[0]?.technician;
            return {
              id: r.id,
              title: r.title,
              status: r.status,
              priority: r.priority,
              priorityLabel: PRIORITY_LABELS[r.priority] || 'Normal',
              serviceName: r.service?.name || null,
              categoryName: r.service?.category?.name || null,
              city: r.location?.city || null,
              state: r.location?.state || null,
              canCancel: CANCELLABLE_STATUSES.includes(r.status),
              assignedTechnician: acceptedTech
                ? `${acceptedTech.user?.firstName || ''} ${acceptedTech.user?.lastName || ''}`.trim()
                : null,
              createdAt: r.createdAt,
            };
          }),
        };
      }

      case 'get_request_details': {
        const reqRecord = await requestService.getRequestById(
          args.requestId,
          context.user.id,
          'CUSTOMER'
        );
        const acceptedAssignment = reqRecord.assignments?.find((a) => a.status === 'ACCEPTED');
        const tech = acceptedAssignment?.technician;

        return {
          ok: true,
          request: {
            id: reqRecord.id,
            title: reqRecord.title,
            description: reqRecord.description,
            status: reqRecord.status,
            priority: reqRecord.priority,
            priorityLabel: PRIORITY_LABELS[reqRecord.priority] || 'Normal',
            canCancel: CANCELLABLE_STATUSES.includes(reqRecord.status),
            service: reqRecord.service ? formatServiceSummary(reqRecord.service) : null,
            location: reqRecord.location
              ? {
                  address: reqRecord.location.address,
                  city: reqRecord.location.city,
                  state: reqRecord.location.state,
                  zipCode: reqRecord.location.zipCode,
                }
              : null,
            scheduledAt: reqRecord.scheduledAt,
            completedAt: reqRecord.completedAt,
            cancelledAt: reqRecord.cancelledAt,
            cancelReason: reqRecord.cancelReason,
            createdAt: reqRecord.createdAt,
            assignedTechnician: tech
              ? {
                  name: `${tech.user?.firstName || ''} ${tech.user?.lastName || ''}`.trim(),
                  averageRating: tech.averageRating,
                  totalJobsCompleted: tech.totalJobsCompleted,
                }
              : null,
            payment: reqRecord.payment
              ? {
                  status: reqRecord.payment.status,
                  amount: reqRecord.payment.amount,
                  method: reqRecord.payment.method,
                  transactionId: reqRecord.payment.transactionId,
                }
              : {
                  status: 'NOT_INITIATED',
                  payableAmount: reqRecord.service?.basePrice ?? 499,
                },
            hasReview: Boolean(reqRecord.review),
          },
        };
      }

      case 'cancel_service_request': {
        const reqRecord = await requestService.getRequestById(
          args.requestId,
          context.user.id,
          'CUSTOMER'
        );

        if (!CANCELLABLE_STATUSES.includes(reqRecord.status)) {
          return {
            ok: false,
            errorCode: 'CANNOT_CANCEL',
            eligible: false,
            currentStatus: reqRecord.status,
            message: `This request cannot be cancelled because its status is already "${reqRecord.status}". Requests can only be cancelled while PENDING, MATCHING, or ASSIGNED.`,
          };
        }

        const hasPriorPendingCancel =
          context.existingPendingAction?.type === 'CANCEL_SERVICE_REQUEST' &&
          context.existingPendingAction?.payload?.requestId === reqRecord.id &&
          !context.pendingActionCreatedInCurrentTurn;

        if (!args.confirmed || !hasPriorPendingCancel || !context.userExplicitlyConfirmed) {
          const card = buildCancellationConfirmationCard(reqRecord, args.cancelReason);
          context.pendingAction = card;
          context.pendingActionCreatedInCurrentTurn = true;
          context.confirmationCard = card;

          return {
            ok: true,
            status: 'PENDING_CONFIRMATION',
            requiresConfirmation: true,
            confirmationCard: card,
            message: 'Human approval required: present the cancellation summary and wait for explicit customer confirmation before cancelling.',
          };
        }

        const cancelAction = {
          type: 'CANCEL_SERVICE_REQUEST',
          payload: {
            requestId: reqRecord.id,
            cancelReason: args.cancelReason,
          },
          summary: context.existingPendingAction.summary,
        };
        const result = await executeConfirmedPendingAction(cancelAction, context.user);
        if (result.ok) {
          context.pendingAction = null;
          context.confirmationCard = null;
          context.executedAction = result;
        }
        return result;
      }

      // ── 5. Payment Assistance ──
      case 'get_payment_history': {
        const res = await paymentService.getCustomerPayments(context.user.id, {
          page: 1,
          limit: args.limit,
          status: args.status,
        });

        return {
          ok: true,
          totalItems: res.pagination?.totalItems || 0,
          payments: (res.data || []).map((p) => ({
            paymentId: p.id,
            requestId: p.requestId,
            requestTitle: p.request?.title || 'Service Booking',
            serviceName: p.request?.service?.name || null,
            amount: p.amount,
            currency: 'INR',
            status: p.status,
            method: p.method || 'RAZORPAY',
            transactionId: p.transactionId || null,
            checkoutPath: `/customer/requests/${p.requestId}`,
            createdAt: p.createdAt,
          })),
          paymentsPortalPath: '/customer/payments',
        };
      }

      case 'get_payment_status': {
        try {
          const payment = await paymentService.getByRequestId(
            args.requestId,
            context.user.id,
            'CUSTOMER'
          );
          return {
            ok: true,
            payment: {
              paymentId: payment.id,
              requestId: payment.requestId,
              requestTitle: payment.request?.title || null,
              serviceName: payment.request?.service?.name || null,
              amount: payment.amount,
              currency: 'INR',
              status: payment.status,
              method: payment.method || 'RAZORPAY',
              transactionId: payment.transactionId || null,
              checkoutPath: `/customer/requests/${payment.requestId}`,
              paymentsPortalPath: '/customer/payments',
              createdAt: payment.createdAt,
            },
          };
        } catch (err) {
          if (err.errorCode === 'NOT_FOUND' || err.statusCode === 404) {
            const reqRecord = await requestService.getRequestById(
              args.requestId,
              context.user.id,
              'CUSTOMER'
            );
            return {
              ok: true,
              payment: {
                requestId: reqRecord.id,
                requestTitle: reqRecord.title,
                serviceName: reqRecord.service?.name || null,
                status: 'NOT_INITIATED',
                payableAmount: reqRecord.service?.basePrice ?? 499,
                currency: 'INR',
                checkoutPath: `/customer/requests/${reqRecord.id}`,
                paymentsPortalPath: '/customer/payments',
                guidance: 'Payment has not been initiated yet. Open the Request Detail page and click "Pay with Razorpay" to pay securely.',
              },
            };
          }
          throw err;
        }
      }

      // ── 6. Technician Operations ──
      case 'get_technician_profile': {
        const profile = await technicianService.getProfile(context.user.id);
        return {
          ok: true,
          profile: {
            profileId: profile.id,
            userId: profile.userId,
            name: `${profile.user?.firstName || ''} ${profile.user?.lastName || ''}`.trim() || 'Technician',
            verificationStatus: profile.verificationStatus,
            availability: profile.availability,
            experienceYears: profile.experienceYears ?? 0,
            bio: profile.bio || null,
            averageRating: Number((profile.averageRating || 0).toFixed(1)),
            totalReviews: profile.totalReviews || 0,
            totalJobsCompleted: profile.totalJobsCompleted || 0,
            services: (profile.technicianServices || []).map((ts) => ({
              serviceId: ts.serviceId,
              name: ts.service?.name || null,
              hourlyRate: ts.hourlyRate ?? ts.service?.basePrice ?? null,
            })),
            serviceAreas: (profile.serviceAreas || []).map((a) => ({
              city: a.city,
              state: a.state,
            })),
          },
          portalPaths: {
            dashboard: '/technician/dashboard',
            availableRequests: '/technician/requests',
            assignedJobs: '/technician/jobs',
          },
        };
      }

      case 'get_available_jobs': {
        const [availRes, profile] = await Promise.all([
          technicianService.getAvailableRequests(context.user.id, { page: 1, limit: 50 }),
          technicianService.getProfile(context.user.id).catch(() => null),
        ]);

        let jobs = (availRes.data || []).map((a) => formatTechnicianAssignment(a, { includeCustomer: false }));

        if (args.search) {
          const needle = args.search.toLowerCase();
          jobs = jobs.filter((j) =>
            `${j.title} ${j.description || ''} ${j.serviceName || ''} ${j.categoryName || ''}`
              .toLowerCase()
              .includes(needle)
          );
        }

        if (args.city) {
          const cityNeedle = args.city.toLowerCase();
          jobs = jobs.filter((j) => (j.location?.city || '').toLowerCase().includes(cityNeedle));
        }

        return {
          ok: true,
          totalPendingOffers: availRes.totalItems || jobs.length,
          filteredCount: Math.min(jobs.length, args.limit),
          jobs: jobs.slice(0, args.limit),
          technicianStatus: profile
            ? {
                verificationStatus: profile.verificationStatus,
                availability: profile.availability,
                registeredServices: (profile.technicianServices || [])
                  .map((ts) => ts.service?.name)
                  .filter(Boolean),
                serviceCities: (profile.serviceAreas || []).map((a) => a.city).filter(Boolean),
              }
            : null,
          availableRequestsPath: '/technician/requests',
        };
      }

      case 'get_my_jobs': {
        const fetchAssigned = args.scope === 'assigned' || args.scope === 'all';
        const fetchHistory = args.scope === 'history' || args.scope === 'all';

        const [assignedRes, historyRes] = await Promise.all([
          fetchAssigned
            ? technicianService.getAssignedJobs(context.user.id, { page: 1, limit: args.limit })
            : Promise.resolve(null),
          fetchHistory
            ? technicianService.getJobHistory(context.user.id, { page: 1, limit: args.limit })
            : Promise.resolve(null),
        ]);

        return {
          ok: true,
          scope: args.scope,
          assignedJobs: assignedRes
            ? (assignedRes.data || []).map((a) => formatTechnicianAssignment(a, { includeCustomer: true }))
            : undefined,
          totalAssigned: assignedRes ? assignedRes.totalItems || 0 : undefined,
          jobHistory: historyRes
            ? (historyRes.data || []).map((a) => formatTechnicianAssignment(a, { includeCustomer: true }))
            : undefined,
          totalHistory: historyRes ? historyRes.totalItems || 0 : undefined,
          assignedJobsPath: '/technician/jobs',
        };
      }

      case 'update_technician_availability': {
        const profile = await technicianService.getProfile(context.user.id);
        if (args.availability === 'ONLINE' && profile.verificationStatus !== 'APPROVED') {
          return {
            ok: false,
            errorCode: 'NOT_VERIFIED',
            message: 'You cannot go ONLINE until your KYC verification status is APPROVED by an Admin.',
          };
        }
        if (profile.availability === args.availability) {
          return {
            ok: true,
            status: 'ALREADY_SET',
            availability: profile.availability,
            message: `Your availability is already set to ${profile.availability}.`,
          };
        }

        return stageOrExecuteConfirmedAction({
          context,
          actionType: 'TECHNICIAN_AVAILABILITY',
          matchesPriorPayload: (p) => p.availability === args.availability,
          confirmed: args.confirmed,
          buildCard: () =>
            buildConfirmationCard(
              'TECHNICIAN_AVAILABILITY',
              'Confirm Availability Change',
              { availability: args.availability },
              {
                currentStatus: profile.availability,
                targetStatus: args.availability,
                verificationStatus: profile.verificationStatus,
              }
            ),
          promptMessage:
            'Human approval required: present the availability summary card and wait for explicit technician confirmation.',
        });
      }

      case 'respond_to_job_request': {
        const availRes = await technicianService.getAvailableRequests(context.user.id, {
          page: 1,
          limit: 50,
        });
        const match = (availRes.data || []).find((a) => a.request?.id === args.requestId);
        if (!match) {
          return {
            ok: false,
            errorCode: 'REQUEST_NOT_FOUND',
            message: 'No matching pending job offer was found for your technician account.',
          };
        }

        const formatted = formatTechnicianAssignment(match);
        return stageOrExecuteConfirmedAction({
          context,
          actionType: 'TECHNICIAN_JOB_RESPONSE',
          matchesPriorPayload: (p) =>
            p.requestId === args.requestId && p.decision === args.decision,
          confirmed: args.confirmed,
          buildCard: () =>
            buildConfirmationCard(
              'TECHNICIAN_JOB_RESPONSE',
              args.decision === 'ACCEPT' ? 'Confirm Accepting Job' : 'Confirm Declining Job',
              { requestId: args.requestId, decision: args.decision },
              {
                requestId: formatted.requestId,
                requestTitle: formatted.title,
                serviceName: formatted.serviceName,
                estimatedPrice: formatted.basePrice,
                priorityLabel: formatted.priorityLabel,
                city: formatted.location?.city || null,
                address: formatted.location?.address || null,
                decision: args.decision,
              }
            ),
          promptMessage:
            'Human approval required: present the job response summary card and wait for explicit confirmation before accepting or rejecting.',
        });
      }

      case 'update_job_status': {
        const assignedRes = await technicianService.getAssignedJobs(context.user.id, {
          page: 1,
          limit: 50,
        });
        const match = (assignedRes.data || []).find((a) => a.request?.id === args.requestId);
        if (!match) {
          return {
            ok: false,
            errorCode: 'REQUEST_NOT_ASSIGNED',
            message: 'You are not actively assigned to that service request.',
          };
        }

        const currentStatus = match.request?.status;
        if (currentStatus === 'COMPLETED' || currentStatus === 'CANCELLED') {
          return {
            ok: false,
            errorCode: 'INVALID_STATUS_TRANSITION',
            message: `Cannot update job status because the request is already ${currentStatus}.`,
          };
        }
        if (args.status === 'IN_PROGRESS' && currentStatus !== 'ACCEPTED') {
          return {
            ok: false,
            errorCode: 'INVALID_STATUS_TRANSITION',
            message: `Job is currently "${currentStatus}" and can only be marked IN_PROGRESS from ACCEPTED.`,
          };
        }

        const formatted = formatTechnicianAssignment(match, { includeCustomer: true });
        return stageOrExecuteConfirmedAction({
          context,
          actionType: 'TECHNICIAN_UPDATE_JOB_STATUS',
          matchesPriorPayload: (p) =>
            p.requestId === args.requestId && p.status === args.status,
          confirmed: args.confirmed,
          buildCard: () =>
            buildConfirmationCard(
              'TECHNICIAN_UPDATE_JOB_STATUS',
              args.status === 'COMPLETED' ? 'Confirm Job Completion' : 'Confirm Starting Job',
              { requestId: args.requestId, status: args.status },
              {
                requestId: formatted.requestId,
                requestTitle: formatted.title,
                serviceName: formatted.serviceName,
                currentStatus,
                targetStatus: args.status,
                customerFirstName: formatted.customerFirstName || null,
              }
            ),
          promptMessage:
            'Human approval required: present the job progress summary card and wait for explicit confirmation.',
        });
      }

      // ── 7. Admin Operations ──
      case 'admin_get_platform_stats': {
        const [reqStats, payStats, pendingTechs, approvedTechs] = await Promise.all([
          requestService.getStats(),
          paymentService.getAdminStats(),
          technicianService.getAllTechnicians({ verificationStatus: 'PENDING', limit: 1 }),
          technicianService.getAllTechnicians({ verificationStatus: 'APPROVED', limit: 1 }),
        ]);

        return {
          ok: true,
          requests: reqStats,
          payments: payStats,
          technicians: {
            pendingKycCount: pendingTechs.totalItems || 0,
            approvedCount: approvedTechs.totalItems || 0,
          },
          portalPaths: {
            dashboard: '/admin/dashboard',
            verifications: '/admin/verifications',
            requests: '/admin/requests',
            payments: '/admin/payments',
          },
        };
      }

      case 'admin_list_requests': {
        const res = await requestService.getAllRequests({
          page: 1,
          limit: args.limit,
          status: args.status,
          search: args.search,
        });

        return {
          ok: true,
          totalItems: res.totalItems || 0,
          requests: (res.data || []).map((r) => ({
            id: r.id,
            title: r.title,
            status: r.status,
            priorityLabel: PRIORITY_LABELS[r.priority] || 'Normal',
            serviceName: r.service?.name || null,
            city: r.location?.city || null,
            customerName: r.customer
              ? `${r.customer.firstName || ''} ${r.customer.lastName || ''}`.trim()
              : null,
            assignedTechnician: r.assignments?.[0]?.technician?.user
              ? `${r.assignments[0].technician.user.firstName || ''} ${r.assignments[0].technician.user.lastName || ''}`.trim()
              : null,
            createdAt: r.createdAt,
          })),
          requestsPortalPath: '/admin/requests',
        };
      }

      case 'admin_list_technicians': {
        const res = await technicianService.getAllTechnicians({
          page: 1,
          limit: args.limit,
          verificationStatus: args.verificationStatus,
          availability: args.availability,
          city: args.city,
        });

        return {
          ok: true,
          totalItems: res.totalItems || 0,
          technicians: (res.data || []).map((t) => ({
            ...sanitizePublicTechnician(t),
            totalAssignments: t._count?.assignments ?? 0,
          })),
          verificationsPortalPath: '/admin/verifications',
        };
      }

      case 'admin_get_payments': {
        const res = await paymentService.getAll({
          page: 1,
          limit: args.limit,
          status: args.status,
          requestId: args.requestId,
        });

        return {
          ok: true,
          totalItems: res.pagination?.totalItems || 0,
          payments: (res.data || []).map((p) => ({
            paymentId: p.id,
            requestId: p.requestId,
            requestTitle: p.request?.title || null,
            serviceName: p.request?.service?.name || null,
            customerName: p.request?.customer
              ? `${p.request.customer.firstName || ''} ${p.request.customer.lastName || ''}`.trim()
              : null,
            amount: p.amount,
            currency: 'INR',
            status: p.status,
            method: p.method || 'RAZORPAY',
            transactionId: p.transactionId || null,
            createdAt: p.createdAt,
          })),
          paymentsPortalPath: '/admin/payments',
        };
      }

      case 'admin_get_activity_logs': {
        const where = {};
        if (args.entity) where.entity = args.entity;
        if (args.action) where.action = { contains: args.action, mode: 'insensitive' };

        const res = await activityLogRepository.findAll({
          skip: 0,
          take: args.limit,
          where,
        });

        return {
          ok: true,
          totalItems: res.total || 0,
          logs: (res.data || []).map((l) => ({
            id: l.id,
            action: l.action,
            entity: l.entity,
            entityId: l.entityId,
            actorName: l.user
              ? `${l.user.firstName || ''} ${l.user.lastName || ''}`.trim()
              : null,
            actorRole: l.user?.role || null,
            details: l.details || null,
            createdAt: l.createdAt,
          })),
        };
      }

      case 'admin_verify_technician': {
        const profile = await technicianRepository.findProfileById(args.technicianProfileId);
        if (!profile) {
          return {
            ok: false,
            errorCode: 'TECHNICIAN_NOT_FOUND',
            message: 'No technician profile found matching that technicianProfileId.',
          };
        }
        if (profile.verificationStatus === args.verificationStatus) {
          return {
            ok: true,
            status: 'ALREADY_SET',
            verificationStatus: profile.verificationStatus,
            message: `Technician profile is already ${profile.verificationStatus}.`,
          };
        }

        const techName = `${profile.user?.firstName || ''} ${profile.user?.lastName || ''}`.trim() || 'Technician';
        return stageOrExecuteConfirmedAction({
          context,
          actionType: 'ADMIN_VERIFY_TECHNICIAN',
          matchesPriorPayload: (p) =>
            p.technicianProfileId === args.technicianProfileId &&
            p.verificationStatus === args.verificationStatus,
          confirmed: args.confirmed,
          buildCard: () =>
            buildConfirmationCard(
              'ADMIN_VERIFY_TECHNICIAN',
              args.verificationStatus === 'APPROVED'
                ? 'Confirm Technician KYC Approval'
                : 'Confirm Technician KYC Rejection',
              {
                technicianProfileId: profile.id,
                verificationStatus: args.verificationStatus,
              },
              {
                technicianProfileId: profile.id,
                technicianName: techName,
                currentStatus: profile.verificationStatus,
                targetStatus: args.verificationStatus,
                experienceYears: profile.experienceYears ?? 0,
                services: (profile.technicianServices || []).map((ts) => ts.service?.name).filter(Boolean),
                cities: (profile.serviceAreas || []).map((a) => a.city).filter(Boolean),
              }
            ),
          promptMessage:
            'Human approval required: present the KYC verification summary card and wait for explicit admin confirmation.',
        });
      }

      case 'admin_update_request_status': {
        const reqRecord = await requestService.getRequestById(
          args.requestId,
          context.user.id,
          'ADMIN'
        );
        const allowed = ADMIN_STATUS_TRANSITIONS[reqRecord.status] || [];
        if (!allowed.includes(args.status)) {
          return {
            ok: false,
            errorCode: 'INVALID_STATUS_TRANSITION',
            currentStatus: reqRecord.status,
            allowedTransitions: allowed,
            message: `Cannot transition request from ${reqRecord.status} to ${args.status}. Allowed next statuses: ${allowed.length ? allowed.join(', ') : 'none'}.`,
          };
        }

        return stageOrExecuteConfirmedAction({
          context,
          actionType: 'ADMIN_UPDATE_REQUEST_STATUS',
          matchesPriorPayload: (p) =>
            p.requestId === args.requestId && p.status === args.status,
          confirmed: args.confirmed,
          buildCard: () =>
            buildConfirmationCard(
              'ADMIN_UPDATE_REQUEST_STATUS',
              'Confirm Request Status Transition',
              { requestId: reqRecord.id, status: args.status },
              {
                requestId: reqRecord.id,
                requestTitle: reqRecord.title,
                serviceName: reqRecord.service?.name || 'Service Request',
                currentStatus: reqRecord.status,
                targetStatus: args.status,
              }
            ),
          promptMessage:
            'Human approval required: present the request status transition summary card and wait for explicit admin confirmation.',
        });
      }

      default:
        return {
          ok: false,
          errorCode: 'UNKNOWN_TOOL',
          message: `Tool "${toolName}" is not supported.`,
        };
    }
  } catch (error) {
    logger.warn('AI tool execution error', {
      toolName,
      error: error.message,
      errorCode: error.errorCode,
    });
    return {
      ok: false,
      errorCode: error.errorCode || 'TOOL_EXECUTION_ERROR',
      message: error.message || 'Tool execution failed.',
    };
  }
}

function isAffirmativeConfirmation(text = '') {
  const cleaned = String(text).trim().toLowerCase();
  if (!cleaned) return false;
  if (/\b(no|nope|nah|don't|dont|do not|wait|hold on|change|edit|modify|abort|stop)\b/i.test(cleaned)) {
    return false;
  }
  return /^(yes|yep|yeah|yup|sure|ok|okay|alright|sounds good|confirm|confirmed|proceed|go ahead|do it|book it|create it|cancel it|please confirm|yes please|please proceed|yes,)/i.test(
    cleaned
  );
}

module.exports = {
  GEMINI_TOOL_DECLARATIONS,
  CUSTOMER_ONLY_TOOLS,
  TECHNICIAN_ONLY_TOOLS,
  ADMIN_ONLY_TOOLS,
  getToolDeclarationsForRole,
  executeToolCall,
  executeConfirmedPendingAction,
  matchServicesToText,
  isAffirmativeConfirmation,
};
