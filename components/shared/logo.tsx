import Link from "next/link";
import Image from "next/image";
import { cn } from "@/lib/utils";
import healiLogo from "@/public/images/brand/heali-logo.png";
import healiLogoLight from "@/public/images/brand/heali-logo-light.png";

interface LogoProps {
  href?: string;
  className?: string;
  light?: boolean; // white text on dark bg
}

export function Logo({ href = "/", className, light = false }: LogoProps) {
  return (
    <Link
      href={href}
      aria-label="Heali"
      className={cn("relative block h-12 w-[134px] shrink-0", className)}
    >
      <Image
        src={light ? healiLogoLight : healiLogo}
        alt="Heali"
        fill
        sizes="(min-width: 768px) 179px, 134px"
        className="object-contain"
        priority
      />
    </Link>
  );
}
