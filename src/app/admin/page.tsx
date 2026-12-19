import type { Metadata } from "next";
import { AdminLibrary } from "@/components/admin-library";

export const metadata: Metadata = {
  title: "Song library",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function AdminPage() {
  return <AdminLibrary />;
}
