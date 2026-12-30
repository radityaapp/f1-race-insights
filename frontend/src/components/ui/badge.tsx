import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 text-[11px] font-medium tracking-wide transition-colors",
  {
    variants: {
      variant: {
        default:
          "border-[var(--status-danger-border)] bg-[var(--status-danger-tint)] text-[var(--status-danger)]",
        secondary:
          "border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] text-[var(--text-muted)]",
        outline: "border-[var(--border-strong)] bg-transparent text-[var(--text-muted)]",
        success:
          "border-[var(--status-positive-border)] bg-[var(--status-positive-bg)] text-[var(--status-positive)]",
        warning:
          "border-[var(--status-warning-border)] bg-[var(--status-warning-tint)] text-[var(--status-warning)]",
        destructive:
          "border-[var(--status-danger-border)] bg-[var(--status-danger-tint)] text-[var(--status-danger)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
