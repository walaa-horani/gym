import type { Metadata } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import { Suspense } from "react";
import { GYM_NAME } from "@/lib/brand";
import { Nav } from "./ui/nav";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const spaceGrotesk = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"] });

export const metadata: Metadata = {
  title: GYM_NAME,
  description: "Gym management",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${spaceGrotesk.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col md:flex-row">
        <Suspense fallback={null}>
          <Nav />
        </Suspense>
        <main className="min-w-0 flex-1 px-5 py-8 md:px-10 md:py-10">{children}</main>
      </body>
    </html>
  );
}
