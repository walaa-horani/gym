/** Short label for people. Display only: it is not unique and is never accepted as input. */
export const bookingRef = (bookingId: string) => `BK-${bookingId.slice(0, 8).toUpperCase()}`;
