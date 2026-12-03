import { GYM_NAME } from "@/lib/brand";

export function Brand() {
  return (
    <p className="flex items-center gap-3 font-display font-bold tracking-widest uppercase">
      <span aria-hidden className="grid size-10 place-items-center rounded-xl border border-gold text-gold">
        {GYM_NAME[0]}
      </span>
      {GYM_NAME}
    </p>
  );
}
