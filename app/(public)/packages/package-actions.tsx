"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { Gift, ShoppingCart } from "lucide-react";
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
import { MIN_PACKAGE_SESSIONS } from "./constants";
import { PurchaseAuthGate } from "@/components/shared/purchase-auth-gate";
import { GA_CURRENCY, trackEvent } from "@/lib/analytics/events";
import { useTranslations } from "next-intl";

export interface PackageSummary {
  id: string;
  name: string;
  pricePerTreatment: number;
  numTreatments: number;
}

type Mode = "self" | "gift";
type Step = "choose" | "quantity" | "auth" | "recipient";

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
 */
export function PackageActions({
  pkg,
  isLoggedIn,
  autoOpen = false,
  className,
  children,
}: {
  pkg: PackageSummary;
  isLoggedIn: boolean;
  /** Open on the choice step as soon as the page loads. */
  autoOpen?: boolean;
  /** Classes for the card itself. */
  className?: string;
  /** The card's content, above the two CTAs. */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const t = useTranslations("packages");
  const [open, setOpen] = useState(autoOpen);
  const [mode, setMode] = useState<Mode>("self");
  const [step, setStep] = useState<Step>(autoOpen ? "choose" : "quantity");
  // Tracked locally so authenticating inside the modal continues the purchase
  // rather than reloading the page.
  const [signedIn, setSignedIn] = useState(isLoggedIn);
  const [sessions, setSessions] = useState(
    Math.max(pkg.numTreatments || MIN_PACKAGE_SESSIONS, MIN_PACKAGE_SESSIONS)
  );

  const [buyerName, setBuyerName] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [deliveryMethod, setDeliveryMethod] = useState<"email" | "sms">("email");
  const [contact, setContact] = useState("");
  const [sendNow, setSendNow] = useState(true);
  const [sendOn, setSendOn] = useState("");
  const [message, setMessage] = useState("");

  const total = useMemo(
    () => Number((sessions * pkg.pricePerTreatment).toFixed(2)),
    [sessions, pkg.pricePerTreatment]
  );

  const close = () => {
    setOpen(false);
    // Drop `?buy=` so a refresh doesn't reopen the modal they just closed.
    if (autoOpen) window.history.replaceState(null, "", "/packages");
  };

  const { mutate: buy, isPending: isBuying } = useMutation({
    mutationFn: () => purchasePackage(pkg.id, sessions),
    onSuccess: (result) => {
      if (result.success) {
        trackEvent("purchase", {
          currency: GA_CURRENCY,
          value: total,
          items: [{ item_id: pkg.id, item_name: pkg.name, quantity: sessions }],
        });
        toast.success(t("addedToWallet"));
        close();
        router.push("/packages?tab=mine");
      } else toast.error(result.error ?? t("error"));
    },
    onError: () => toast.error(t("error")),
  });

  const { mutate: send, isPending: isSending } = useMutation({
    mutationFn: () =>
      giftPackage({
        packageId: pkg.id,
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
    setStep("quantity");
    setOpen(true);
    trackEvent("begin_checkout", { checkout_type: `package_${next}` });
  };

  const openChooser = () => {
    setStep("choose");
    setOpen(true);
  };

  const canSend =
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
        className={cn("cursor-pointer", className)}
      >
        {children}

        {/* P61 — two CTAs replace the single "more details" link. They skip
            the choice step, so they don't let the click reach the card. */}
        <div className="mt-4 flex flex-col gap-2">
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
          ) : step === "quantity" ? (
            <div className="flex flex-col gap-4">
              {/* P62 — quantity with a live total and a floor of 5 */}
              <FormField label={t("sessionCount")} htmlFor="sessions">
                <Input
                  id="sessions"
                  type="number"
                  min={MIN_PACKAGE_SESSIONS}
                  value={sessions}
                  onChange={(e) => setSessions(Number(e.target.value) || 0)}
                />
              </FormField>
              {sessions < MIN_PACKAGE_SESSIONS && (
                <p className="text-[14px] text-destructive">
                  {t("minSessions", { count: MIN_PACKAGE_SESSIONS })}
                </p>
              )}

              <p className="rounded-[10px] bg-[#f4f7f7] p-3 text-[15px] text-foreground">
                {sessions} × ₪{pkg.pricePerTreatment} ={" "}
                <strong className="tabular-nums">₪{total}</strong>
              </p>

              <div className="flex gap-3">
                {mode === "gift" ? (
                  // A gift needs no account, signed in or not.
                  <Button
                    disabled={sessions < MIN_PACKAGE_SESSIONS}
                    onClick={() => setStep("recipient")}
                  >
                    {t("continueToRecipient")}
                  </Button>
                ) : !signedIn ? (
                  <Button
                    disabled={sessions < MIN_PACKAGE_SESSIONS}
                    onClick={() => setStep("auth")}
                  >
                    {t("continue")}
                  </Button>
                ) : (
                  <Button
                    disabled={sessions < MIN_PACKAGE_SESSIONS || isBuying}
                    onClick={() => buy()}
                  >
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
                { label: t("sessionCount"), value: String(sessions) },
                { label: t("total"), value: `₪${total}` },
              ]}
              returnPath={`/packages?buy=${pkg.id}`}
              onAuthenticated={() => {
                setSignedIn(true);
                setStep("quantity");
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
                {sessions} {t("treatments")} · <strong className="tabular-nums">₪{total}</strong>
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
                  onClick={() => setStep("quantity")}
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
