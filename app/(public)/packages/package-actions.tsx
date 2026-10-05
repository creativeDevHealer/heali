"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Gift, Minus, Plus, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { giftPackage, purchasePackage } from "./actions";
import { MAX_PACKAGE_SESSIONS, isValidSessionCount, type ScopeOptionGroup } from "./constants";
import { ScopeSelect, useScopeLabel } from "./scope-select";
import { PurchaseAuthGate } from "@/components/shared/purchase-auth-gate";
import { GA_CURRENCY, trackEvent } from "@/lib/analytics/events";
import { useTranslations } from "next-intl";

export interface PackageSummary {
  id: string;
  name: string;
  pricePerTreatment: number;
  numTreatments: number;
  /**
   * The fewest sessions the buyer may choose (client notes 2026-09-28 §2).
   * Falls back to `numTreatments`, which the admin keeps equal to it.
   */
  minSessions?: number;
  /** The buyer picks the field at checkout (the Starter package). */
  buyerChoosesScope?: boolean;
}

type Mode = "self" | "gift";
type Step = "choose" | "details" | "auth" | "recipient";

/**
 * A package card, its two CTAs and the purchase modal behind them — patient
 * notes P61, P62 and P63.
 *
 * The whole card is clickable (client request, 2026-09): it opens the modal on
 * a "for myself or as a gift?" choice. The two buttons skip that choice. A
 * link from elsewhere (`/packages?buy=<id>`) opens the same choice on arrival.
 *
 * Gifting never asks for an account: a signed-out buyer leaves their name and
 * email with the recipient details instead. Buying for yourself still does,
 * because the package has to land in someone's wallet.
 *
 * The buyer chooses how many sessions, from the admin's minimum up, and pays
 * count × the price per session (client notes 2026-09-28 §2 — this reverses
 * 2026-09-14's "exactly the admin's count"; the original Figma modal had the
 * same selector). The server checks the count again. A "customer chooses"
 * package also asks which field it is for.
 */
export function PackageActions({
  pkg,
  isLoggedIn,
  scopeOptions = [],
  autoOpen = false,
  initialSessions,
  className,
  children,
}: {
  pkg: PackageSummary;
  isLoggedIn: boolean;
  /** The count chosen before signing in, carried back by the return link. */
  initialSessions?: number;
  /** The fields a "customer chooses" package can be bought for. */
  scopeOptions?: ScopeOptionGroup[];
  /** Open on the choice step as soon as the page loads. */
  autoOpen?: boolean;
  /** Classes for the card itself. */
  className?: string;
  /** The card's content, above the two CTAs. */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const t = useTranslations("packages");
  const tPlus = useTranslations("packagesPlus");
  const [open, setOpen] = useState(autoOpen);
  const [mode, setMode] = useState<Mode>("self");
  const [step, setStep] = useState<Step>(autoOpen ? "choose" : "details");
  // Tracked locally so authenticating inside the modal continues the purchase
  // rather than reloading the page.
  const [signedIn, setSignedIn] = useState(isLoggedIn);
  const [scope, setScope] = useState("");

  const [buyerName, setBuyerName] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [deliveryMethod, setDeliveryMethod] = useState<"email" | "sms">("email");
  const [contact, setContact] = useState("");
  const [sendNow, setSendNow] = useState(true);
  const [sendOn, setSendOn] = useState("");
  const [message, setMessage] = useState("");

  const minSessions = pkg.minSessions ?? pkg.numTreatments;
  const maxSessions = Math.max(minSessions, MAX_PACKAGE_SESSIONS);
  // Kept as the typed text so the field can be cleared while editing; the
  // number is read from it.
  const [sessionsInput, setSessionsInput] = useState(() =>
    String(
      initialSessions !== undefined && isValidSessionCount(initialSessions, minSessions)
        ? initialSessions
        : minSessions
    )
  );
  const sessions = Number(sessionsInput);
  const sessionsValid = isValidSessionCount(sessions, minSessions);
  const total = sessionsValid ? Number((sessions * pkg.pricePerTreatment).toFixed(2)) : 0;
  const stepSessions = (delta: number) =>
    setSessionsInput(
      String(
        Math.min(maxSessions, Math.max(minSessions, (sessionsValid ? sessions : minSessions) + delta))
      )
    );
  const needsScope = Boolean(pkg.buyerChoosesScope);
  // Everything the details step needs before it can move on.
  const scopeReady = (!needsScope || scope !== "") && sessionsValid;

  // The chosen field, as the buyer reads it in the summaries.
  const chosenScopeLabel = useScopeLabel(scope, scopeOptions);
  const scopeLabel = needsScope ? chosenScopeLabel : "";

  const close = () => {
    setOpen(false);
    // Drop `?buy=` so a refresh doesn't reopen the modal they just closed.
    if (autoOpen) window.history.replaceState(null, "", "/packages");
  };

  const { mutate: buy, isPending: isBuying } = useMutation({
    mutationFn: () => purchasePackage(pkg.id, needsScope ? scope : undefined, sessions),
    onSuccess: (result) => {
      // CardCom on: pay first; the package is added on return (payment-result.tsx).
      if (result.success && result.redirectUrl) {
        toast.message(tPlus("redirectingToPayment"));
        window.location.assign(result.redirectUrl);
        return;
      }
      if (result.success) {
        trackEvent("purchase", {
          currency: GA_CURRENCY,
          value: total,
          items: [{ item_id: pkg.id, item_name: pkg.name, quantity: sessions }],
        });
        toast.success(t("addedToWallet"));
        close();
        // Client notes 2026-10-04 (part 3) — the packages they hold are in the
        // wallet. Its cached copy predates this purchase.
        void queryClient.invalidateQueries({ queryKey: ["wallet"] });
        void queryClient.invalidateQueries({ queryKey: ["wallet-packages"] });
        router.push("/wallet");
      } else toast.error(result.error ?? t("error"));
    },
    onError: () => toast.error(t("error")),
  });

  const { mutate: send, isPending: isSending } = useMutation({
    mutationFn: () =>
      giftPackage({
        packageId: pkg.id,
        scope: needsScope ? scope : undefined,
        sessions,
        recipientName,
        deliveryMethod,
        recipientContact: contact,
        sendOn: sendNow ? null : sendOn,
        personalMessage: message,
        buyerName: signedIn ? undefined : buyerName,
        buyerEmail: signedIn ? undefined : buyerEmail,
      }),
    onSuccess: (result) => {
      // CardCom on: pay first; the gift is recorded and sent on return.
      if (result.success && result.redirectUrl) {
        toast.message(tPlus("redirectingToPayment"));
        window.location.assign(result.redirectUrl);
        return;
      }
      if (result.success) {
        trackEvent("purchase", {
          currency: GA_CURRENCY,
          value: total,
          items: [{ item_id: pkg.id, item_name: pkg.name, item_category: "gift", quantity: sessions }],
        });
        toast.success(sendNow ? t("giftSent") : t("giftScheduled"));
        close();
      } else toast.error(result.error ?? t("error"));
    },
    onError: () => toast.error(t("error")),
  });

  const openWith = (next: Mode) => {
    setMode(next);
    // P40 — an unauthenticated buyer configures the purchase first and then
    // meets the gate, rather than being bounced to /login before they've
    // decided anything.
    setStep("details");
    setOpen(true);
    trackEvent("begin_checkout", { checkout_type: `package_${next}` });
  };

  const openChooser = () => {
    setStep("choose");
    setOpen(true);
  };

  const canSend =
    scopeReady &&
    recipientName.trim().length > 0 &&
    contact.trim().length > 0 &&
    (sendNow || sendOn.length > 0) &&
    (signedIn || (buyerName.trim().length > 0 && buyerEmail.trim().length > 0));

  const choiceButtonClass =
    "flex items-center gap-3 rounded-[12px] border border-border-input bg-white p-4 text-start text-[16px] font-medium text-foreground transition-colors hover:border-primary";

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={openChooser}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openChooser();
          }
        }}
        // Full row height, buttons pinned to the bottom: cards with shorter text
        // would otherwise leave their buttons higher than their neighbours'.
        className={cn("flex h-full cursor-pointer flex-col", className)}
      >
        {children}

        {/* P61 — two CTAs replace the single "more details" link. They skip
            the choice step, so they don't let the click reach the card. */}
        <div className="mt-auto flex flex-col gap-2 pt-4">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openWith("self");
            }}
            className="flex h-[42px] items-center justify-center gap-2 rounded-[10px] bg-white/95 text-[15px] font-medium text-[#21544E] transition-colors hover:bg-white"
          >
            <ShoppingCart className="size-4" />
            {t("buyForMyself")}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openWith("gift");
            }}
            className="flex h-[42px] items-center justify-center gap-2 rounded-[10px] border border-white/60 text-[15px] text-white transition-colors hover:bg-white/10"
          >
            <Gift className="size-4" />
            {t("buyAsGift")}
          </button>
        </div>
      </div>

      {/* Outside the card on purpose: React events bubble through portals, so
          a dialog inside the clickable card would re-trigger it on every click. */}
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent className="max-w-[520px]">
          <DialogHeader>
            <DialogTitle>
              {step === "auth"
                ? t("continueToPayment")
                : mode === "gift" && step === "recipient"
                  ? t("recipientDetails")
                  : pkg.name}
            </DialogTitle>
          </DialogHeader>

          {step === "choose" ? (
            <div className="flex flex-col gap-3">
              <p className="text-[15px] text-muted-foreground">{t("chooseWho")}</p>
              <button type="button" className={choiceButtonClass} onClick={() => openWith("self")}>
                <ShoppingCart className="size-5 shrink-0 text-primary" />
                {t("buyForMyself")}
              </button>
              <button type="button" className={choiceButtonClass} onClick={() => openWith("gift")}>
                <Gift className="size-5 shrink-0 text-primary" />
                {t("buyAsGift")}
              </button>
            </div>
          ) : step === "details" ? (
            <div className="flex flex-col gap-4">
              {/* Client, 2026-09-14 — the Starter package is bought for a field
                  the buyer picks: Heali All, a treatment type or a specialty. */}
              {needsScope && (
                <FormField label={t("scopeLabel")} htmlFor={`scope-${pkg.id}`} required>
                  <ScopeSelect
                    id={`scope-${pkg.id}`}
                    value={scope}
                    onChange={setScope}
                    options={scopeOptions}
                  />
                  <span className="mt-1 block text-[13px] text-muted-foreground">{t("scopeHint")}</span>
                </FormField>
              )}

              {/* Client notes 2026-09-28 §2 — the buyer chooses how many
                  sessions, from the admin's minimum up. */}
              <FormField label={tPlus("chooseSessions")} htmlFor={`sessions-${pkg.id}`} required>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={tPlus("decreaseSessions")}
                    disabled={sessionsValid && sessions <= minSessions}
                    onClick={() => stepSessions(-1)}
                    className="flex size-12 shrink-0 items-center justify-center rounded-[10px] border border-border-input bg-white text-foreground transition-colors hover:border-primary disabled:opacity-40"
                  >
                    <Minus className="size-4" />
                  </button>
                  <Input
                    id={`sessions-${pkg.id}`}
                    type="number"
                    inputMode="numeric"
                    min={minSessions}
                    max={maxSessions}
                    step={1}
                    value={sessionsInput}
                    onChange={(e) => setSessionsInput(e.target.value)}
                    className="w-[96px] text-center tabular-nums"
                  />
                  <button
                    type="button"
                    aria-label={tPlus("increaseSessions")}
                    disabled={sessionsValid && sessions >= maxSessions}
                    onClick={() => stepSessions(1)}
                    className="flex size-12 shrink-0 items-center justify-center rounded-[10px] border border-border-input bg-white text-foreground transition-colors hover:border-primary disabled:opacity-40"
                  >
                    <Plus className="size-4" />
                  </button>
                </div>
                <span
                  className={cn(
                    "mt-1 block text-[13px]",
                    sessionsValid ? "text-muted-foreground" : "text-destructive"
                  )}
                >
                  {sessionsValid
                    ? tPlus("chooseSessionsHint", { min: minSessions })
                    : tPlus("invalidSessionCount", { min: minSessions, max: maxSessions })}
                </span>
              </FormField>

              {/* P62 — the chosen count, with the total it comes to */}
              <p className="rounded-[10px] bg-[#f4f7f7] p-3 text-[15px] text-foreground">
                {sessions} {t("treatments")} × ₪{pkg.pricePerTreatment} ={" "}
                <strong className="tabular-nums">₪{total}</strong>
              </p>

              <div className="flex gap-3">
                {mode === "gift" ? (
                  // A gift needs no account, signed in or not.
                  <Button disabled={!scopeReady} onClick={() => setStep("recipient")}>
                    {t("continueToRecipient")}
                  </Button>
                ) : !signedIn ? (
                  <Button disabled={!scopeReady} onClick={() => setStep("auth")}>
                    {t("continue")}
                  </Button>
                ) : (
                  <Button disabled={!scopeReady || isBuying} onClick={() => buy()}>
                    {isBuying ? (
                      <Spinner size="sm" className="border-white/30 border-t-white" />
                    ) : (
                      t("buyPackage")
                    )}
                  </Button>
                )}
                <Button variant="secondary" className="bg-[#f4f7f7]" onClick={close}>
                  {t("cancel")}
                </Button>
              </div>
            </div>
          ) : step === "auth" ? (
            /* P40–P44, scenario C — package purchase with no appointment */
            <PurchaseAuthGate
              summaryTitle={t("purchaseSummary")}
              summaryLines={[
                { label: t("packageLabel"), value: pkg.name },
                ...(scopeLabel ? [{ label: t("scopeLabel"), value: scopeLabel }] : []),
                { label: t("sessionCount"), value: String(sessions) },
                { label: t("total"), value: `₪${total}` },
              ]}
              returnPath={`/packages?buy=${pkg.id}&sessions=${sessions}`}
              onAuthenticated={() => {
                setSignedIn(true);
                setStep("details");
              }}
            />
          ) : (
            /* P63 — the gift step, in the same modal */
            <div className="flex flex-col gap-4">
              {!signedIn && (
                <div className="flex flex-col gap-3 rounded-[12px] border border-border-input bg-[#f9fbfb] p-4">
                  <div>
                    <p className="text-[15px] font-medium text-foreground">{t("fromSection")}</p>
                    <p className="text-[13px] text-muted-foreground">{t("buyerHint")}</p>
                  </div>
                  <FormField label={t("buyerName")} htmlFor="buyerName" required>
                    <Input
                      id="buyerName"
                      value={buyerName}
                      onChange={(e) => setBuyerName(e.target.value)}
                      autoComplete="name"
                    />
                  </FormField>
                  <FormField label={t("buyerEmail")} htmlFor="buyerEmail" required>
                    <Input
                      id="buyerEmail"
                      type="email"
                      value={buyerEmail}
                      onChange={(e) => setBuyerEmail(e.target.value)}
                      autoComplete="email"
                      placeholder="name@example.com"
                    />
                  </FormField>
                </div>
              )}

              <FormField label={t("recipientName")} htmlFor="recipientName" required>
                <Input
                  id="recipientName"
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                />
              </FormField>

              <div className="flex flex-col gap-2">
                <span className="text-[14px] font-medium text-foreground">{t("deliveryMethod")}</span>
                <div className="flex gap-3">
                  {(
                    [
                      { key: "email", labelKey: "email" },
                      { key: "sms", labelKey: "sms" },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => setDeliveryMethod(option.key)}
                      className={cn(
                        "flex-1 rounded-[10px] border px-4 py-2.5 text-[15px] transition-colors",
                        deliveryMethod === option.key
                          ? "border-primary bg-primary/5 font-medium text-primary"
                          : "border-border-input bg-white text-foreground"
                      )}
                    >
                      {t(option.labelKey)}
                    </button>
                  ))}
                </div>
                <Input
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder={deliveryMethod === "email" ? "name@example.com" : "050-0000000"}
                  inputMode={deliveryMethod === "email" ? "email" : "tel"}
                />
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-[14px] font-medium text-foreground">{t("whenToSend")}</span>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setSendNow(true)}
                    className={cn(
                      "flex-1 rounded-[10px] border px-4 py-2.5 text-[15px] transition-colors",
                      sendNow
                        ? "border-primary bg-primary/5 font-medium text-primary"
                        : "border-border-input bg-white text-foreground"
                    )}
                  >
                    {t("now")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSendNow(false)}
                    className={cn(
                      "flex-1 rounded-[10px] border px-4 py-2.5 text-[15px] transition-colors",
                      !sendNow
                        ? "border-primary bg-primary/5 font-medium text-primary"
                        : "border-border-input bg-white text-foreground"
                    )}
                  >
                    {t("onDate")}
                  </button>
                </div>
                {!sendNow && (
                  <Input
                    type="date"
                    value={sendOn}
                    min={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => setSendOn(e.target.value)}
                  />
                )}
              </div>

              <FormField label={t("personalMessage")} htmlFor="message">
                <textarea
                  id="message"
                  value={message}
                  maxLength={200}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={3}
                  className="w-full rounded-[10px] border border-border-input bg-white p-3 text-[15px]"
                />
                <span className="mt-1 block text-[13px] tabular-nums text-muted-foreground">
                  {message.length}/200
                </span>
              </FormField>

              <p className="rounded-[10px] bg-[#f4f7f7] p-3 text-[15px] text-foreground">
                {sessions} {t("treatments")}
                {scopeLabel ? ` · ${scopeLabel}` : ""} ·{" "}
                <strong className="tabular-nums">₪{total}</strong>
              </p>

              <div className="flex gap-3">
                <Button disabled={!canSend || isSending} onClick={() => send()}>
                  {isSending ? (
                    <Spinner size="sm" className="border-white/30 border-t-white" />
                  ) : (
                    t("purchaseAndSend")
                  )}
                </Button>
                <Button
                  variant="secondary"
                  className="bg-[#f4f7f7]"
                  onClick={() => setStep("details")}
                >
                  {t("back")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
