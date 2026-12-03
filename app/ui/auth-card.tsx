import Link from "next/link";
import type { ReactNode } from "react";
import { Brand } from "./brand";

type Props = { title: string; intro: string; link: { href: string; label: string }; children: ReactNode };

export function AuthCard({ title, intro, link, children }: Props) {
  return (
    <div className="mx-auto flex max-w-md flex-col gap-8 pt-8 md:pt-20">
      <Brand />
      <section className="card md:p-8">
        <h1 className="font-display text-3xl font-semibold">{title}</h1>
        <p className="mt-2 mb-6 text-sm text-muted">{intro}</p>
        {children}
      </section>
      <Link href={link.href} className="text-center text-sm text-gold hover:underline">
        {link.label}
      </Link>
    </div>
  );
}

export function Field({ label, ...input }: { label: string } & React.ComponentProps<"input">) {
  return (
    <label className="flex flex-col gap-2 text-sm font-medium">
      {label}
      <input {...input} required className="field" />
    </label>
  );
}
