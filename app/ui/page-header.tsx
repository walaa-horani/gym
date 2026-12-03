import type { ReactNode } from "react";

export function PageHeader({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="text-xs font-semibold tracking-[0.18em] text-gold uppercase">{eyebrow}</p>
        <h1 className="mt-2 font-display text-3xl font-semibold md:text-4xl">{title}</h1>
      </div>
      {children}
    </header>
  );
}
