import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Relay • Delivery rescue",
  description:
    "Resolve failed deliveries with multilingual chat and live dispatch updates.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
