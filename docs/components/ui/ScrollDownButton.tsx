"use client";

import { ChevronsDown } from "lucide-react";

interface ScrollDownButtonProps {
  label: string;
  onNext: () => void;
  className?: string;
}

export default function ScrollDownButton({
  label,
  onNext,
  className,
}: ScrollDownButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onNext}
      className={`group inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/85 backdrop-blur-md transition-colors hover:bg-white/20 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${className ?? ""}`}
    >
      <ChevronsDown
        className="size-6 transition-transform duration-200 group-hover:translate-y-0.5 motion-safe:animate-bounce"
        strokeWidth={1.75}
        aria-hidden="true"
      />
    </button>
  );
}
