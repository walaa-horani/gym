"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { CheckIcon } from "@/app/ui/icons";

type Outcome =
  | "CONFIRMED"
  | "SEAT_TAKEN"
  | "ALREADY_BOOKED"
  | "MEMBERSHIP_INVALID"
  | "CLASS_UNAVAILABLE"
  | "RATE_LIMITED"
  | "UNAUTHENTICATED"
  | "UNKNOWN";

type Card = { badge: string; tone: string; title: string; text: string; link?: { href: string; label: string; primary?: boolean } };

const CARDS: Record<Outcome, Card> = {
  CONFIRMED: {
    badge: "Confirmed",
    tone: "border-gold text-gold",
    title: "Seat secured",
    text: "Your spot is locked in. A reference is saved to your bookings.",
    link: { href: "/bookings", label: "View my bookings", primary: true },
  },
  SEAT_TAKEN: {
    badge: "Seat taken",
    tone: "border-dim text-silver",
    title: "That was the last seat",
    text: "Another member booked it a moment before you. No booking was created on your account.",
    link: { href: "/classes", label: "See other classes" },
  },
  ALREADY_BOOKED: {
    badge: "Already booked",
    tone: "border-info text-info",
    title: "You’re already in",
    text: "You already hold a seat in this class. Only one seat is held for you.",
    link: { href: "/bookings", label: "View booking" },
  },
  MEMBERSHIP_INVALID: {
    badge: "Membership",
    tone: "border-warn text-warn",
    title: "Membership expired or not active",
    text: "You need a membership that covers the class date. Your past bookings stay available.",
    link: { href: "/memberships", label: "Renew membership", primary: true },
  },
  CLASS_UNAVAILABLE: {
    badge: "Unavailable",
    tone: "border-dim text-silver",
    title: "This class can’t be booked",
    text: "It was cancelled or has already started. No booking was created.",
    link: { href: "/classes", label: "See other classes" },
  },
  RATE_LIMITED: {
    badge: "Slow down",
    tone: "border-warn text-warn",
    title: "Too many attempts",
    text: "Wait a few minutes, then try again.",
  },
  UNAUTHENTICATED: {
    badge: "Signed out",
    tone: "border-warn text-warn",
    title: "Please sign in again",
    text: "Your session has ended.",
    link: { href: "/login", label: "Sign in", primary: true },
  },
  UNKNOWN: {
    badge: "Not confirmed",
    tone: "border-warn text-warn",
    title: "We didn’t get an answer",
    text: "Try again. The same request is sent, so you can’t end up with two seats.",
  },
};

// After one of these the server has decided, so the next click is a new intent with a new key.
const DECIDED: readonly Outcome[] = [
  "CONFIRMED",
  "SEAT_TAKEN",
  "ALREADY_BOOKED",
  "MEMBERSHIP_INVALID",
  "CLASS_UNAVAILABLE",
];

async function requestSeat(classId: string, key: string): Promise<Outcome> {
  try {
    const response = await fetch(`/api/classes/${classId}/bookings`, {
      method: "POST",
      headers: { "Idempotency-Key": key },
    });
    const body = await response.json();
    const code: string = body.outcome ?? body.error?.code;
    return Object.hasOwn(CARDS, code) ? (code as Outcome) : "UNKNOWN";
  } catch {
    return "UNKNOWN";
  }
}

type Props = { classId: string; title: string; full: boolean; bookingRef: string | null };

export function BookSeat({ classId, title, full, bookingRef }: Props) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // One key per booking intent: reused by retries, dropped once the server has decided.
  const intentKey = useRef<string | null>(null);
  // A ref, because a second click can arrive before React has rendered the disabled button.
  const inFlight = useRef(false);

  // Leaving the page or seeing the seat as booked ends the intent. Next.js keeps hidden pages mounted,
  // so without this an old key could replay "confirmed" for a booking that was cancelled meanwhile.
  useLayoutEffect(() => {
    if (bookingRef) intentKey.current = null;
  }, [bookingRef]);
  useLayoutEffect(
    () => () => {
      intentKey.current = null;
      setOutcome(null);
    },
    [],
  );

  async function book() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setOutcome(null);

    const key = (intentKey.current ??= crypto.randomUUID());
    const result = await requestSeat(classId, key);
    if (DECIDED.includes(result)) intentKey.current = null;

    inFlight.current = false;
    setPending(false);
    setOutcome(result);
    if (DECIDED.includes(result)) router.refresh();
  }

  const card = outcome && CARDS[outcome];
  return (
    <>
      <div className="w-full text-center lg:w-52">
        {bookingRef ? (
          <>
            <p className="btn w-full border border-gold text-gold">
              <CheckIcon /> Booked
            </p>
            <p className="mt-2 text-xs text-muted">Ref {bookingRef}</p>
          </>
        ) : full ? (
          <button disabled className="btn w-full border border-line text-muted">
            Class full
          </button>
        ) : (
          <button onClick={book} disabled={pending} aria-label={`Book seat: ${title}`} className="btn btn-gold w-full">
            {pending ? "Booking…" : outcome === "UNKNOWN" ? "Try again" : "Book seat"}
          </button>
        )}
      </div>
      <div role="status" className={card ? "w-full border-t border-line pt-5" : "sr-only"}>
        {card && (
          <>
            <p className={`badge ${card.tone}`}>{card.badge}</p>
            <h3 className="mt-3 font-display text-xl font-semibold">{card.title}</h3>
            <p className="mt-1 text-sm text-muted">{card.text}</p>
            {card.link && (
              <Link href={card.link.href} className={`btn mt-4 ${card.link.primary ? "btn-gold" : "btn-quiet"}`}>
                {card.link.label}
              </Link>
            )}
          </>
        )}
      </div>
    </>
  );
}
