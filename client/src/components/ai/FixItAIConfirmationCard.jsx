import {
  CheckCircle2,
  XCircle,
  MapPin,
  Wrench,
  AlertTriangle,
  Calendar,
  IndianRupee,
  Image as ImageIcon,
  ShieldCheck,
  Radio,
  ArrowRight,
  Briefcase,
} from 'lucide-react';
import { Badge, Button } from '../common';

function SummaryRow({ label, value }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <div className="flex items-start justify-between gap-2">
      <span className="text-surface-500 shrink-0">{label}</span>
      <span className="font-semibold text-surface-900 text-right">{value}</span>
    </div>
  );
}

const CARD_META = {
  CREATE_SERVICE_REQUEST: {
    confirmLabel: 'Confirm & Book',
    cancelLabel: 'Cancel',
    tone: 'primary',
    Icon: Wrench,
  },
  CANCEL_SERVICE_REQUEST: {
    confirmLabel: 'Confirm Cancel',
    cancelLabel: 'Keep Request',
    tone: 'danger',
    Icon: AlertTriangle,
  },
  TECHNICIAN_AVAILABILITY: {
    confirmLabel: 'Confirm Status',
    cancelLabel: 'Cancel',
    tone: 'primary',
    Icon: Radio,
  },
  TECHNICIAN_JOB_RESPONSE: {
    confirmLabel: 'Confirm Decision',
    cancelLabel: 'Dismiss',
    tone: 'dynamic_decision',
    Icon: Briefcase,
  },
  TECHNICIAN_UPDATE_JOB_STATUS: {
    confirmLabel: 'Confirm Update',
    cancelLabel: 'Cancel',
    tone: 'primary',
    Icon: Wrench,
  },
  ADMIN_VERIFY_TECHNICIAN: {
    confirmLabel: 'Confirm KYC',
    cancelLabel: 'Cancel',
    tone: 'dynamic_kyc',
    Icon: ShieldCheck,
  },
  ADMIN_UPDATE_REQUEST_STATUS: {
    confirmLabel: 'Confirm Status',
    cancelLabel: 'Cancel',
    tone: 'dynamic_status',
    Icon: Wrench,
  },
};

export default function FixItAIConfirmationCard({
  card,
  isActive = false,
  loading = false,
  onConfirm,
  onCancel,
}) {
  if (!card || !card.summary) return null;

  const summary = card.summary;
  const meta = CARD_META[card.type] || {
    confirmLabel: 'Confirm Action',
    cancelLabel: 'Cancel',
    tone: 'primary',
    Icon: Wrench,
  };

  const isDangerTone =
    meta.tone === 'danger' ||
    (meta.tone === 'dynamic_decision' && summary.decision === 'REJECT') ||
    (meta.tone === 'dynamic_kyc' && summary.targetStatus === 'REJECTED') ||
    (meta.tone === 'dynamic_status' && summary.targetStatus === 'CANCELLED');

  const Icon = meta.Icon;

  const confirmText =
    card.type === 'TECHNICIAN_JOB_RESPONSE'
      ? summary.decision === 'ACCEPT'
        ? 'Accept Job'
        : 'Decline Job'
      : card.type === 'ADMIN_VERIFY_TECHNICIAN'
        ? summary.targetStatus === 'APPROVED'
          ? 'Approve KYC'
          : 'Reject KYC'
        : meta.confirmLabel;

  return (
    <div
      className={`
        mt-2.5 rounded-2xl border p-3.5 space-y-3 text-xs
        ${isDangerTone
          ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800'
          : 'bg-primary-50/70 dark:bg-primary-950/30 border-primary-200 dark:border-primary-800'}
      `}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-surface-200/80 dark:border-surface-300/60">
        <div className="flex items-center gap-2 min-w-0">
          <Icon
            className={`w-4 h-4 shrink-0 ${
              isDangerTone
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-primary-600 dark:text-primary-400'
            }`}
          />
          <span className="font-bold text-surface-900 truncate">{card.title}</span>
        </div>
        <Badge variant={isActive ? 'PENDING' : 'neutral'} size="sm">
          {isActive ? 'Awaiting Approval' : 'Processed'}
        </Badge>
      </div>

      {/* Summary Body by Card Type */}
      {card.type === 'CREATE_SERVICE_REQUEST' && (
        <div className="space-y-2 text-[11.5px] text-surface-700">
          <SummaryRow label="Service" value={summary.serviceName} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-surface-500">Base Estimate</span>
            <span className="font-extrabold text-primary-600 dark:text-primary-400 flex items-center gap-0.5">
              <IndianRupee className="w-3 h-3" />
              {summary.estimatedPrice}
            </span>
          </div>
          <SummaryRow label="Problem" value={summary.title} />
          <div className="p-2 rounded-xl bg-white/80 dark:bg-surface-200/60 border border-surface-200 dark:border-surface-300 text-[11px] text-surface-600 leading-relaxed">
            {summary.description}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-surface-500">Priority</span>
            <Badge
              variant={summary.priority === 2 ? 'error' : summary.priority === 1 ? 'warning' : 'info'}
              size="sm"
            >
              {summary.priorityLabel || 'Normal'}
            </Badge>
          </div>
          {summary.scheduledAt && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-surface-500 flex items-center gap-1">
                <Calendar className="w-3 h-3" /> Preferred Time
              </span>
              <span className="font-medium text-surface-800 text-right">
                {new Date(summary.scheduledAt).toLocaleString()}
              </span>
            </div>
          )}
          {summary.location && (
            <div className="flex items-start justify-between gap-2">
              <span className="text-surface-500 flex items-center gap-1 shrink-0">
                <MapPin className="w-3 h-3" /> Location
              </span>
              <span className="font-medium text-surface-800 text-right">
                {summary.location.address}, {summary.location.city}, {summary.location.state} -{' '}
                {summary.location.zipCode}
              </span>
            </div>
          )}
          {summary.imageCount > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-surface-500 flex items-center gap-1">
                <ImageIcon className="w-3 h-3" /> Attachments
              </span>
              <span className="font-medium text-surface-800">{summary.imageCount} photo(s)</span>
            </div>
          )}
        </div>
      )}

      {card.type === 'CANCEL_SERVICE_REQUEST' && (
        <div className="space-y-2 text-[11.5px] text-surface-700">
          <SummaryRow label="Request" value={summary.requestTitle} />
          <SummaryRow label="Service" value={summary.serviceName} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-surface-500">Current Status</span>
            <Badge variant={summary.currentStatus} size="sm">{summary.currentStatus}</Badge>
          </div>
          <div className="p-2 rounded-xl bg-white/80 dark:bg-surface-200/60 border border-surface-200 dark:border-surface-300 text-[11px] text-surface-600">
            <span className="font-semibold text-surface-700">Reason: </span>
            {summary.cancelReason}
          </div>
        </div>
      )}

      {card.type === 'TECHNICIAN_AVAILABILITY' && (
        <div className="space-y-2 text-[11.5px] text-surface-700">
          <div className="flex items-center justify-between gap-2">
            <span className="text-surface-500">Availability Switch</span>
            <div className="flex items-center gap-1.5">
              <Badge variant="neutral" size="sm">{summary.currentStatus}</Badge>
              <ArrowRight className="w-3 h-3 text-surface-400" />
              <Badge variant={summary.targetStatus === 'ONLINE' ? 'success' : 'warning'} size="sm">
                {summary.targetStatus}
              </Badge>
            </div>
          </div>
          <SummaryRow label="KYC Verification" value={summary.verificationStatus} />
        </div>
      )}

      {card.type === 'TECHNICIAN_JOB_RESPONSE' && (
        <div className="space-y-2 text-[11.5px] text-surface-700">
          <SummaryRow label="Job" value={summary.requestTitle} />
          <SummaryRow label="Service" value={summary.serviceName} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-surface-500">Base Value</span>
            <span className="font-extrabold text-primary-600 dark:text-primary-400 flex items-center gap-0.5">
              <IndianRupee className="w-3 h-3" />
              {summary.estimatedPrice}
            </span>
          </div>
          <SummaryRow label="Priority" value={summary.priorityLabel} />
          <SummaryRow
            label="Location"
            value={[summary.address, summary.city].filter(Boolean).join(', ')}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-surface-500">Decision</span>
            <Badge variant={summary.decision === 'ACCEPT' ? 'success' : 'error'} size="sm">
              {summary.decision}
            </Badge>
          </div>
        </div>
      )}

      {(card.type === 'TECHNICIAN_UPDATE_JOB_STATUS' ||
        card.type === 'ADMIN_UPDATE_REQUEST_STATUS') && (
        <div className="space-y-2 text-[11.5px] text-surface-700">
          <SummaryRow label="Request" value={summary.requestTitle} />
          <SummaryRow label="Service" value={summary.serviceName} />
          <SummaryRow label="Customer" value={summary.customerFirstName} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-surface-500">Status Transition</span>
            <div className="flex items-center gap-1.5">
              <Badge variant={summary.currentStatus} size="sm">{summary.currentStatus}</Badge>
              <ArrowRight className="w-3 h-3 text-surface-400" />
              <Badge variant={summary.targetStatus} size="sm">{summary.targetStatus}</Badge>
            </div>
          </div>
        </div>
      )}

      {card.type === 'ADMIN_VERIFY_TECHNICIAN' && (
        <div className="space-y-2 text-[11.5px] text-surface-700">
          <SummaryRow label="Technician" value={summary.technicianName} />
          <SummaryRow
            label="Experience"
            value={summary.experienceYears !== undefined ? `${summary.experienceYears} yrs` : null}
          />
          <SummaryRow
            label="Skills"
            value={Array.isArray(summary.services) && summary.services.length > 0 ? summary.services.join(', ') : null}
          />
          <SummaryRow
            label="Cities"
            value={Array.isArray(summary.cities) && summary.cities.length > 0 ? summary.cities.join(', ') : null}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-surface-500">KYC Verification</span>
            <div className="flex items-center gap-1.5">
              <Badge variant={summary.currentStatus} size="sm">{summary.currentStatus}</Badge>
              <ArrowRight className="w-3 h-3 text-surface-400" />
              <Badge
                variant={summary.targetStatus === 'APPROVED' ? 'success' : 'error'}
                size="sm"
              >
                {summary.targetStatus}
              </Badge>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Human Approval Actions */}
      {isActive && (
        <div className="flex items-center gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant={isDangerTone ? 'danger' : 'primary'}
            icon={CheckCircle2}
            loading={loading}
            disabled={loading}
            onClick={() => onConfirm?.(card.actionId)}
            className="flex-1 text-xs font-bold"
          >
            {confirmText}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            icon={XCircle}
            disabled={loading}
            onClick={() => onCancel?.(card.actionId)}
            className="text-xs font-semibold"
          >
            {meta.cancelLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
