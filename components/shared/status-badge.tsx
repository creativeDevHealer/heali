"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type Status =
  | "approved"
  | "pending"
  | "pending_approval"
  | "rejected"
  | "submitted"
  | "draft"
  | "confirmed"
  | "completed"
  | "canceled"
  | "declined"
  | "requested"
  // Therapist notes #33 / #76 — "Verified" is not a booking_status value in the
  // DB. It's derived: a session whose qr_scanned_at is set. Kept distinct from
  // "completed" because only QR-verified sessions are payable (#58).
  | "verified";

// Labels live in the `sharedUi` namespace, keyed by status value; only the
// colour lives here.
const statusConfig: Record<Status, { labelKey: string; className: string }> = {
  approved: { labelKey: "statusApproved", className: "bg-accent/20 text-green-800 border-accent" },
  confirmed: { labelKey: "statusConfirmed", className: "bg-accent/20 text-green-800 border-accent" },
  completed: { labelKey: "statusCompleted", className: "bg-accent/20 text-green-800 border-accent" },
  verified: { labelKey: "statusVerified", className: "bg-[#e9deff] text-[#5b21b6] border-[#c4b5fd]" },
  pending: { labelKey: "statusPending", className: "bg-yellow-100 text-yellow-800 border-yellow-300" },
  pending_approval: { labelKey: "statusPendingApproval", className: "bg-yellow-100 text-yellow-800 border-yellow-300" },
  submitted: { labelKey: "statusSubmitted", className: "bg-yellow-100 text-yellow-800 border-yellow-300" },
  requested: { labelKey: "statusRequested", className: "bg-blue-100 text-blue-800 border-blue-300" },
  draft: { labelKey: "statusDraft", className: "bg-muted text-muted-foreground border-border" },
  rejected: { labelKey: "statusRejected", className: "bg-destructive/10 text-destructive border-destructive/30" },
  canceled: { labelKey: "statusCanceled", className: "bg-destructive/10 text-destructive border-destructive/30" },
  declined: { labelKey: "statusDeclined", className: "bg-destructive/10 text-destructive border-destructive/30" },
};

interface StatusBadgeProps {
  status: Status;
  className?: string;
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const t = useTranslations("sharedUi");
  const config = statusConfig[status];

  return (
    <Badge
      variant="outline"
      className={cn(
        "text-xs font-medium",
        // An unknown status keeps the neutral chip and shows the raw value.
        config?.className ?? "bg-muted text-muted-foreground border-border",
        className
      )}
    >
      {config ? t(config.labelKey) : status}
    </Badge>
  );
}
