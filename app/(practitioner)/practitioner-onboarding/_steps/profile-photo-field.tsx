"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Camera } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** What the upload route accepts; checked here too so a wrong file fails fast. */
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * The therapist's profile photo — PRD §8.4 ("Image/logo", required) and
 * therapist note #53 (no photo, no publication).
 *
 * Uploads through /api/upload-avatar rather than a server action: that route
 * is the one place that validates the file, saves it on both the user and the
 * practitioner row, queues the uniform-background job (#55), and publishes an
 * approved therapist who was waiting only for a photo. Used by the onboarding
 * "About" step and by the profile page, so both behave the same.
 */
export function ProfilePhotoField({
  value,
  onUploaded,
  fallback,
  error,
  className,
}: {
  value: string | null;
  onUploaded: (url: string) => void;
  /** Shown inside the circle when there is no photo — usually initials. */
  fallback?: string;
  /** A validation message from the surrounding form. */
  error?: string;
  className?: string;
}) {
  const t = useTranslations("practitionerPlus.photo");
  const inputId = useId();
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  // The route overwrites one path per user, so the URL doesn't change between
  // uploads; a local stamp makes the browser show the new file straight away.
  const [version, setVersion] = useState(0);

  const upload = async (file: File) => {
    setUploadError("");
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setUploadError(t("wrongType"));
      return;
    }
    if (file.size > MAX_BYTES) {
      setUploadError(t("tooLarge", { mb: MAX_BYTES / (1024 * 1024) }));
      return;
    }
    setIsUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/upload-avatar", { method: "POST", body });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.url) {
        setUploadError(payload?.error ?? t("uploadFailed"));
        return;
      }
      setVersion(Date.now());
      onUploaded(payload.url as string);
    } catch {
      setUploadError(t("uploadFailed"));
    } finally {
      setIsUploading(false);
    }
  };

  const shownError = uploadError || error;
  const src = value ? (version ? `${value}${value.includes("?") ? "&" : "?"}t=${version}` : value) : null;

  return (
    <div className={cn("flex items-center gap-4", className)}>
      {/* First in DOM = visual right in RTL: the photo, then its label. */}
      <label
        htmlFor={inputId}
        className={cn(
          "relative flex size-[96px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border bg-muted text-[24px] font-medium text-muted-foreground",
          shownError ? "border-destructive" : "border-border-input",
          isUploading && "cursor-wait"
        )}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={t("previewAlt")} className="size-full object-cover" />
        ) : (
          <span aria-hidden>{fallback || <Camera className="size-7" />}</span>
        )}
        {isUploading && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/40">
            <Spinner size="sm" className="border-white/30 border-t-white" />
          </span>
        )}
      </label>

      <div className="flex min-w-0 flex-col items-start gap-1">
        <span className="text-[15px] font-medium text-foreground">
          {t("label")} <span className="text-destructive">*</span>
        </span>
        <span className="text-[13px] text-muted-foreground">{t("hint")}</span>
        <label
          htmlFor={inputId}
          className="cursor-pointer text-[14px] font-medium text-primary hover:underline"
        >
          {value ? t("replace") : t("upload")}
        </label>
        <input
          id={inputId}
          type="file"
          accept={ACCEPTED_TYPES.join(",")}
          className="sr-only"
          disabled={isUploading}
          aria-invalid={Boolean(shownError)}
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Cleared so picking the same file again still fires a change.
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
        {shownError && (
          <span role="alert" className="text-[13px] text-destructive">
            {shownError}
          </span>
        )}
      </div>
    </div>
  );
}
