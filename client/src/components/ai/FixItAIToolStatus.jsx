import { CheckCircle2, Clock, AlertCircle, Wrench } from 'lucide-react';

const TOOL_LABELS = {
  search_services: 'Searched Services',
  get_service_details: 'Checked Service Pricing',
  recommend_service: 'Matched Problem to Service',
  find_technicians: 'Searched Verified Technicians',
  get_technician_reviews: 'Fetched Technician Reviews',
  collect_booking_details: 'Updated Booking Draft',
  check_technician_availability: 'Checked Availability',
  create_service_request: 'Service Request Booking',
  get_my_requests: 'Loaded Your Requests',
  get_request_details: 'Fetched Request Details',
  cancel_service_request: 'Request Cancellation',
  get_payment_history: 'Checked Payment History',
  get_payment_status: 'Checked Payment Status',
  get_technician_profile: 'Loaded Technician Profile',
  get_available_jobs: 'Checked Available Jobs',
  get_my_jobs: 'Loaded Technician Jobs',
  update_technician_availability: 'Availability Switch',
  respond_to_job_request: 'Job Offer Decision',
  update_job_status: 'Job Status Update',
  admin_get_platform_stats: 'Loaded Platform Stats',
  admin_list_requests: 'Listed Platform Requests',
  admin_list_technicians: 'Listed Technicians',
  admin_get_payments: 'Loaded Platform Payments',
  admin_get_activity_logs: 'Loaded Audit Logs',
  admin_verify_technician: 'Technician KYC Update',
  admin_update_request_status: 'Request Status Transition',
};

export default function FixItAIToolStatus({ tools = [] }) {
  if (!Array.isArray(tools) || tools.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5 mb-2">
      {tools.map((tool, index) => {
        const status = tool.status || 'SUCCESS';
        const isPending = status === 'PENDING_CONFIRMATION' || status === 'COLLECTING_DETAILS';
        const isError =
          status === 'ERROR' ||
          status === 'AUTH_REQUIRED' ||
          status === 'FORBIDDEN' ||
          status === 'CANNOT_CANCEL' ||
          status === 'INVALID_TOOL_ARGUMENTS' ||
          status === 'SERVICE_NOT_FOUND' ||
          status === 'TECHNICIAN_NOT_FOUND';

        const badgeClass = isError
          ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
          : isPending
          ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
          : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';

        const Icon = isError ? AlertCircle : isPending ? Clock : CheckCircle2;

        return (
          <span
            key={`${tool.name}-${index}`}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badgeClass}`}
          >
            <Icon className="w-3 h-3 shrink-0" />
            <span>{TOOL_LABELS[tool.name] || tool.name}</span>
          </span>
        );
      })}
    </div>
  );
}
