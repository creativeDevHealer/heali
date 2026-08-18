"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Password field with a show/hide toggle — patient notes #10 and #12.
 *
 * The toggle sits on the visual LEFT (the end of the inline axis in RTL), so it
 * uses the logical `end-3` rather than a physical `left-3`. Padding is added to
 * the same side so long passwords don't run underneath the button.
 *
 * Forwards its ref so it drops straight into react-hook-form's `register()`.
 */
const PasswordInput = React.forwardRef<
  HTMLInputElement,
  Omit<React.ComponentProps<"input">, "type">
>(function PasswordInput({ className, ...props }, ref) {
  const t = useTranslations("sharedUi");
  const [visible, setVisible] = React.useState(false);

  return (
    <div className="relative">
      <Input
        ref={ref}
        type={visible ? "text" : "password"}
        className={cn("pe-12", className)}
        {...props}
      />
      <button
        type="button"
        // Purely decorative for keyboard/AT users who already have the value;
        // exposed with a label so the state change is announced.
        aria-label={visible ? t("hidePassword") : t("showPassword")}
        aria-pressed={visible}
        onClick={() => setVisible((v) => !v)}
        className="absolute top-1/2 end-3 -translate-y-1/2 flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        tabIndex={-1}
      >
        {visible ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
      </button>
    </div>
  );
});

export { PasswordInput };
