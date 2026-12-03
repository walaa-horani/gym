"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export function NavLink({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  const active = usePathname().startsWith(href);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-11 items-center gap-3 rounded-xl px-4 text-sm font-medium whitespace-nowrap ${
        active ? "bg-[#16191e] text-foreground [&_svg]:text-gold" : "text-muted hover:text-foreground"
      }`}
    >
      {icon}
      {children}
    </Link>
  );
}
