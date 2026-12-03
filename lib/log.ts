/** One JSON object per line. Pass fixed names and IDs only: never error messages, tokens or keys. */
export function logEvent(event: string, fields: Record<string, string | number | boolean> = {}): void {
  console.warn(JSON.stringify({ event, at: new Date().toISOString(), ...fields }));
}
