import type { Metadata } from "next";
import { Suspense } from "react";
import JoinLeague from "@/components/JoinLeague";
import PageHeader from "@/components/PageHeader";
import { SITE_NAME } from "@/lib/season";

export const metadata: Metadata = {
  title: `Your league on ${SITE_NAME}`,
  description: "Tap your team to get lineup help, trade ideas and playoff odds for your league. No login needed.",
  robots: { index: false, follow: false },
};

async function Join({ params }: { params: Promise<{ code: string }> }) {
  return <JoinLeague code={(await params).code} />;
}

export default function JoinPage(props: { params: Promise<{ code: string }> }) {
  return (
    <>
      <PageHeader />
      <main className="mx-auto max-w-lg px-4 py-8">
        <Suspense fallback={<p className="text-slate-400">Loading the league…</p>}><Join {...props} /></Suspense>
      </main>
    </>
  );
}
