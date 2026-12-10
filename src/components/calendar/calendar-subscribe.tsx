"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { LinkIcon, Check } from "lucide-react";
import { toast } from "sonner";

/**
 * `token` is the member's personal feed secret, when they have created one.
 * With it the subscription includes events limited to their roles or tier;
 * without it the public feed carries only untargeted events, and the member
 * can create a personal link from their profile.
 */
export function CalendarSubscribe({ token }: { token?: string | null } = {}) {
  const [copied, setCopied] = useState(false);

  function handleSubscribe() {
    const url = token
      ? `${window.location.origin}/api/calendar.ics?token=${token}`
      : `${window.location.origin}/api/calendar.ics`;
    const webcalUrl = url.replace(/^https?:/, "webcal:");

    // Try to open webcal URL (works on iOS/macOS)
    window.open(webcalUrl, "_blank");

    // Also copy to clipboard as fallback
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      toast.success(
        token
          ? "Calendar URL copied — paste it into your calendar app if it didn't open automatically"
          : "Calendar URL copied. This public feed shows open events only — create a personal link on your profile to include events limited to your roles or tier.",
      );
      setTimeout(() => setCopied(false), 3000);
    }).catch(() => {});
  }

  return (
    <Button variant="outline" size="sm" onClick={handleSubscribe}>
      {copied ? <Check className="mr-1 h-4 w-4" /> : <LinkIcon className="mr-1 h-4 w-4" />}
      Subscribe
    </Button>
  );
}
