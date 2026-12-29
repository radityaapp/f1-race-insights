import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const alertVariants = cva(
  "relative grid w-full grid-cols-[0_1fr] items-start gap-y-1 rounded-sm border px-3.5 py-3 text-xs has-[>svg]:grid-cols-[1rem_1fr] has-[>svg]:gap-x-3 [&>svg]:col-start-1 [&>svg]:row-start-1 [&>svg]:mt-0.5 [&>svg]:h-4 [&>svg]:w-4 [&>:not(svg)]:col-start-2",
  {
    variants: {
      variant: {
        default: "border-[#222227] bg-[#111114] text-[#F4F4F5] [&>svg]:text-[#A1A1AA]",
        info: "border-[#2E2E35] bg-[#111114] text-[#F4F4F5] [&>svg]:text-[#A1A1AA]",
        warning: "border-amber-500/40 bg-[#18140D] text-amber-100 [&>svg]:text-amber-400",
        destructive: "border-red-500/45 bg-[#190E10] text-red-100 [&>svg]:text-red-400",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface AlertProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof alertVariants> {}

export const Alert = React.forwardRef<HTMLDivElement, AlertProps>(
  ({ className, variant, ...props }, ref) => (
    <div ref={ref} role="alert" className={cn(alertVariants({ variant }), className)} {...props} />
  ),
);
Alert.displayName = "Alert";

export const AlertTitle = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h5 ref={ref} className={cn("font-semibold leading-snug tracking-tight", className)} {...props} />
));
AlertTitle.displayName = "AlertTitle";

export const AlertDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("leading-relaxed text-[#A1A1AA]", className)} {...props} />
));
AlertDescription.displayName = "AlertDescription";
