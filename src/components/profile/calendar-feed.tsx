"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { createCalendarFeedToken, regenerateCalendarFeedToken } from "@/lib/actions/calendar-feed";
import { toast } from "sonner";
import { Check, Copy, RefreshCw } from "lucide-react";

export function CalendarFeed({ token: initialToken }: { token: string | null }) {
  const [token, setToken] = useState(initialToken);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  const feedUrl = token
    ? `${typeof window === "undefined" ? "" : window.location.origin}/api/calendar.ics?token=${token}`
    : null;

  function handleCreate() {
    startTransition(async () => {
      try {
        setToken(await createCalendarFeedToken());
        toast.success("Personal calendar link created");
      } catch {
        toast.error("Could not create the link. Please try again.");
      }
    });
  }

  function handleRegenerate() {
    if (
      !confirm(
        "Create a new link? Any calendar app using the old link will stop updating until you re-subscribe.",
      )
    ) {
      return;
    }
    startTransition(async () => {
      try {
        setToken(await regenerateCalendarFeedToken());
        toast.success("New link created — re-subscribe in your calendar app");
      } catch {
        toast.error("Could not create a new link. Please try again.");
      }
    });
  }

  function handleCopy() {
    if (!feedUrl) return;
    navigator.clipboard
      .writeText(feedUrl)
      .then(() => {
        setCopied(true);
        toast.success("Calendar link copied");
        setTimeout(() => setCopied(false), 3000);
      })
      .catch(() => toast.error("Could not copy — select the link and copy it manually"));
  }

  function handleSubscribe() {
    if (!feedUrl) return;
    window.open(feedUrl.replace(/^https?:/, "webcal:"), "_blank");
  }

  if (!token) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          Create a private link to subscribe to the calendar in your own calendar app. It
          includes the events you can see, including any limited to your roles or
          membership tier.
        </p>
        <Button size="sm" onClick={handleCreate} disabled={pending}>
          {pending ? "Creating…" : "Create calendar link"}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        This link is private — anyone who has it can see your events. If you share it by
        accident, create a new one.
      </p>
      <code className="block overflow-x-auto rounded bg-muted px-2 py-1 text-xs break-all">
        {feedUrl}
      </code>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={handleSubscribe}>
          Subscribe
        </Button>
        <Button size="sm" variant="outline" onClick={handleCopy}>
          {copied ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}
          Copy
        </Button>
        <Button size="sm" variant="outline" onClick={handleRegenerate} disabled={pending}>
          <RefreshCw className="mr-1 h-4 w-4" />
          {pending ? "Working…" : "New link"}
        </Button>
      </div>
    </div>
  );
}
