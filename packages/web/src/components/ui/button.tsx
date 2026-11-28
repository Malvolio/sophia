import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ComponentProps } from "react";

// shadcn/ui Button pattern, styled for this small experiment.
const variants = cva("inline-flex min-h-12 items-center justify-center rounded-full px-7 py-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-800 disabled:pointer-events-none disabled:opacity-50", {
  variants: { variant: { default: "bg-teal-950 text-white hover:bg-teal-800", outline: "border border-stone-300 bg-transparent text-stone-700 hover:bg-stone-100" } },
  defaultVariants: { variant: "default" },
});
export function Button({ className, variant, asChild = false, ...props }: ComponentProps<"button"> & VariantProps<typeof variants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={twMerge(clsx(variants({ variant }), className))} {...props} />;
}
