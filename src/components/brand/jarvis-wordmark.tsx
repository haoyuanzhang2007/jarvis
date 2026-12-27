import { PROJECT_NAME } from "@/lib/project-info";
import Link from "next/link";
import { JarvisMark } from "@/components/brand/jarvis-mark";
import { cn } from "@/lib/utils";

export function JarvisWordmark({
  className,
  markClassName,
  textClassName,
  href,
}: {
  className?: string;
  markClassName?: string;
  textClassName?: string;
  /** When set, the lockup is one link with the product name as its label. */
  href?: string;
}) {
  const lockup = (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <JarvisMark
        variant="tile"
        className={cn("size-8 shrink-0 rounded-[22%] shadow-1", markClassName)}
      />
      <span
        className={cn(
          "truncate text-lg font-semibold tracking-title text-fg",
          textClassName,
        )}
      >
        {PROJECT_NAME}
      </span>
    </span>
  );

  return href ? (
    <Link href={href} className="focus-ring inline-flex rounded-md">
      {lockup}
    </Link>
  ) : (
    lockup
  );
}
