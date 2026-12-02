import Link from "next/link";

export default function Home() {
  return (
    <main>
      <h1>Gym</h1>
      <Link href="/classes">Classes</Link>
    </main>
  );
}
