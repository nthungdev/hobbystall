import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Skeleton({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden className={cn("skeleton", className)} {...props} />;
}

/** N placeholder rows at a fixed height so the real rows replace them without shifting. */
export function SkeletonRows({
  count,
  rowClassName,
  className,
}: {
  count: number;
  rowClassName?: string;
  className?: string;
}) {
  return (
    <div aria-hidden className={cn("flex flex-col", className)}>
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className={cn(
            "flex h-14 items-center gap-3 border-b px-3",
            rowClassName,
          )}
        >
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="ml-auto h-4 w-16" />
        </div>
      ))}
    </div>
  );
}
