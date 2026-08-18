"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  fetchTeamMembers,
  inviteTeamMember,
  removeTeamMember,
  type TeamMemberRow,
  type TeamMemberStatus,
} from "./actions";

/** Colour only — the label is resolved through next-intl inside the component. */
const STATUS_META: Record<
  TeamMemberStatus,
  { labelKey: "statusOwner" | "statusActive" | "statusPending"; className: string }
> = {
  owner: { labelKey: "statusOwner", className: "bg-[#e8f0ef] text-primary" },
  active: { labelKey: "statusActive", className: "bg-[#e0ffed] text-[#0d8a27]" },
  pending: { labelKey: "statusPending", className: "bg-[#fff4d6] text-[#8a5d00]" },
};

export default function TeamPage() {
  const t = useTranslations("business.team");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const dateLocale = locale === "he" ? "he-IL" : "en-GB";
  const queryClient = useQueryClient();
  const [showInvite, setShowInvite] = useState(false);
  const [email, setEmail] = useState("");
  const [removeTarget, setRemoveTarget] = useState<TeamMemberRow | null>(null);

  const { data: members = [], isLoading } = useQuery({
    queryKey: ["org-team"],
    queryFn: fetchTeamMembers,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["org-team"] });

  const { mutate: invite, isPending: isInviting } = useMutation({
    mutationFn: () => inviteTeamMember(email),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastInvited"));
        // #53 — closing the form discards the entry either way.
        setEmail("");
        setShowInvite(false);
        refresh();
      } else toast.error(result.error ?? tCommon("error"));
    },
  });

  const { mutate: remove } = useMutation({
    mutationFn: (memberId: string) => removeTeamMember(memberId),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastRemoved"));
        refresh();
      } else toast.error(result.error ?? tCommon("error"));
      setRemoveTarget(null);
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* #49 — subtitle sets expectations: access, not permissions */}
        <div>
          <h1 className="text-[28px] font-semibold text-foreground md:text-[34px]">
            {t("title")}
          </h1>
          <p className="mt-1 text-[15px] text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Button
          onClick={() => {
            setShowInvite((v) => !v);
            setEmail("");
          }}
        >
          <Plus className="size-4" />
          {t("inviteMember")}
        </Button>
      </div>

      {showInvite && (
        <form
          className="flex flex-col gap-4 rounded-[14px] border border-border bg-white p-5"
          onSubmit={(e) => {
            e.preventDefault();
            invite();
          }}
        >
          <FormField label={t("emailLabel")} htmlFor="inviteEmail" required>
            <Input
              id="inviteEmail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("emailPlaceholder")}
              autoFocus
            />
          </FormField>
          <div className="flex gap-3">
            <Button type="submit" disabled={!email.trim() || isInviting}>
              {isInviting ? (
                <Spinner size="sm" className="border-white/30 border-t-white" />
              ) : (
                t("sendInvite")
              )}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="bg-[#f4f7f7]"
              onClick={() => {
                setShowInvite(false);
                setEmail("");
              }}
            >
              {tCommon("cancel")}
            </Button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : (
        /* #50 — active members and pending invites in one list */
        <div className="overflow-x-auto rounded-[14px] border border-border bg-white">
          <table className="w-full min-w-[560px] text-[15px]">
            <thead>
              <tr className="border-b border-border text-[14px] text-muted-foreground">
                <th className="px-4 py-3 text-start font-normal">{t("colMember")}</th>
                <th className="px-4 py-3 text-start font-normal">{t("colJoined")}</th>
                <th className="px-4 py-3 text-start font-normal">{t("colStatus")}</th>
                <th className="px-4 py-3 text-start font-normal" />
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3">
                    <span className="block text-foreground">{member.fullName ?? member.email}</span>
                    {member.fullName && (
                      <span className="block text-[13px] text-muted-foreground">
                        {member.email}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">
                    {member.joinedAt
                      ? new Date(member.joinedAt).toLocaleDateString(dateLocale)
                      : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[12px] font-medium",
                        STATUS_META[member.status].className
                      )}
                    >
                      {t(STATUS_META[member.status].labelKey)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {/* Hidden entirely for the owner row (#50) */}
                    {member.status !== "owner" && (
                      <button
                        type="button"
                        onClick={() => setRemoveTarget(member)}
                        className="text-[14px] text-destructive hover:underline"
                      >
                        {member.status === "pending" ? t("cancelInvite") : t("remove")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {removeTarget && (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setRemoveTarget(null);
          }}
          /* #51 / #52 — the wording differs because the consequence differs */
          title={
            removeTarget.status === "pending"
              ? t("cancelInviteTitle", { email: removeTarget.email })
              : t("removeAccessTitle", {
                  name: removeTarget.fullName ?? removeTarget.email,
                })
          }
          description={
            removeTarget.status === "pending"
              ? t("cancelInviteDescription")
              : t("removeAccessDescription")
          }
          confirmLabel={
            removeTarget.status === "pending"
              ? t("cancelInviteConfirm")
              : t("removeAccessConfirm")
          }
          destructive
          onConfirm={() => remove(removeTarget.id)}
        />
      )}
    </div>
  );
}
