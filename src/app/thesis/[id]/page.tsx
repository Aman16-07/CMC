import { Suspense } from "react";
import { ThesisMonitor } from "@/components/ThesisMonitor";

export default function ThesisPage({ params }: PageProps<"/thesis/[id]">) {
  return (
    <Suspense fallback={<div className="p-10 text-center text-sm text-muted">Loading…</div>}>
      <ThesisMonitorLoader params={params} />
    </Suspense>
  );
}

async function ThesisMonitorLoader({ params }: { params: PageProps<"/thesis/[id]">["params"] }) {
  const { id } = await params;
  return <ThesisMonitor id={id} />;
}
