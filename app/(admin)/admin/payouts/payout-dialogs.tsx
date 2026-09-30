"use client";

/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The two inputs the payout actions need from an admin, shared by the payouts,
 * treatments and therapist screens so a hold or an offset is asked for the same
 * way everywhere. Both reset whenever they open.
 */

/** A reason, required — placing a hold (Agreement §7.4), rejecting a treatment type. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  placeholder,
  confirmLabel,
  isPending,
  destructive = false,
  minLength = 3,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  label: string;
  placeholder?: string;
  confirmLabel: string;
  isPending?: boolean;
  destructive?: boolean;
  minLength?: number;
  onConfirm: (reason: string) => void;
}) {
  const tc = useTranslations("common");
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) setReason("");
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader className="text-start sm:text-start">
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <FormField label={label} htmlFor="payout-reason">
          <textarea
            id="payout-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={placeholder}
            className="min-h-[90px] w-full resize-none rounded-[10px] border border-border-input px-3 py-2 text-[14px] outline-none focus:border-primary"
            autoFocus
          />
        </FormField>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {tc("cancel")}
          </Button>
          <Button
            type="button"
            variant={destructive ? "destructive" : "default"}
            disabled={isPending || reason.trim().length < minLength}
            onClick={() => onConfirm(reason.trim())}
          >
            {isPending ? <Spinner size="sm" /> : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** An offset — Agreement §7.5: an amount and the reason, both required. */
export function OffsetDialog({
  open,
  onOpenChange,
  therapistName,
  isPending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  therapistName: string;
  isPending?: boolean;
  onConfirm: (amount: number, reason: string) => void;
}) {
  const t = useTranslations("adminPlus");
  const tc = useTranslations("common");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) {
      setAmount("");
      setReason("");
    }
  }, [open]);

  const value = Number(amount);
  const valid = Number.isFinite(value) && value > 0 && reason.trim().length >= 3;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader className="text-start sm:text-start">
          <DialogTitle>{t("offsets.dialogTitle")}</DialogTitle>
          <DialogDescription>{t("offsets.dialogBody", { name: therapistName })}</DialogDescription>
        </DialogHeader>
        <FormField label={t("offsets.amountLabel")} htmlFor="offset-amount">
          <Input
            id="offset-amount"
            type="number"
            min="1"
            step="0.01"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            autoFocus
          />
        </FormField>
        <FormField label={t("offsets.reasonLabel")} htmlFor="offset-reason">
          <textarea
            id="offset-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("offsets.reasonPlaceholder")}
            className="min-h-[90px] w-full resize-none rounded-[10px] border border-border-input px-3 py-2 text-[14px] outline-none focus:border-primary"
          />
        </FormField>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            {tc("cancel")}
          </Button>
          <Button
            type="button"
            disabled={isPending || !valid}
            onClick={() => onConfirm(value, reason.trim())}
          >
            {isPending ? <Spinner size="sm" /> : t("offsets.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
