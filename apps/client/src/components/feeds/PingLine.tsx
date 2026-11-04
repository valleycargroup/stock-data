import type { PingStatus } from "@/lib/api";

// One line on a feed page: whether the app tells Stock Data when a car changes, and when it last did.
const PingLine = ({ app, ping }: { app: string; ping?: PingStatus }) => {
  if (!ping) return null;
  if (!ping.keyConfigured) {
    return <p className="text-xs text-muted-foreground">{app} cannot tell Stock Data when a car changes yet (no key set up on this server).</p>;
  }
  return (
    <p className="text-xs text-muted-foreground">
      {app} tells Stock Data when a car changes, and Stock Data pulls about {ping.delaySeconds} seconds later.{" "}
      {ping.lastPingAt ? `Last told ${new Date(ping.lastPingAt).toLocaleString()}${ping.lastPingReason ? ` (${ping.lastPingReason})` : ""}.` : "Not told anything since this server started."}
      {ping.waiting ? " A pull is waiting to run." : ""}
    </p>
  );
};

export default PingLine;
