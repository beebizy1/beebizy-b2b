import { Link } from "wouter";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: "h-7",
  md: "h-9",
  lg: "h-11",
  xl: "h-14 sm:h-16",
} as const;

export function BrandLogo({
  size = "md",
  className,
}: {
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex shrink-0 items-center", className)}>
      <img
        src="/beebizy-logo.png?v=20261212"
        alt="Beebizy"
        /* Intrinsic size of the asset, so the browser reserves the right box and the
           layout doesn't jump while it loads. */
        width={512}
        height={512}
        className={cn("w-auto object-contain", SIZES[size])}
      />
    </span>
  );
}

/** The logo as a link home. `to` differs between the marketing site and the app. */
export function BrandLogoLink({
  to = "/",
  size = "md",
  className,
}: {
  to?: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <Link href={to} className={cn("inline-flex shrink-0 items-center rounded-md", className)} aria-label="Beebizy home">
      <BrandLogo size={size} />
    </Link>
  );
}
