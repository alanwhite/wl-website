import { prisma } from "@/lib/prisma";
import { getSiteInfo, getSiteTimezone, canAccessProjectArtifact } from "@/lib/config";
import { SYSTEM_LEVELS } from "@/lib/auth-helpers";
import { NextRequest, NextResponse } from "next/server";

function escapeIcal(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

/**
 * Format a UTC Date as a local-time iCal string in the given timezone.
 * Uses Intl.DateTimeFormat to get the local time components.
 */
function formatInTimezone(date: Date, timezone: string): string {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}T${get("hour")}${get("minute")}${get("second")}`;
}

function formatDateOnly(date: Date, timezone: string): string {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}`;
}

function formatUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function recurrenceToRRule(recurrence: string): string | null {
  switch (recurrence) {
    case "weekly": return "RRULE:FREQ=WEEKLY";
    case "monthly": return "RRULE:FREQ=MONTHLY";
    case "yearly": return "RRULE:FREQ=YEARLY";
    default: return null;
  }
}

/**
 * Resolve an optional ?token= into the member it belongs to, with the role
 * slugs and tier level needed for the access checks. Returns null when no
 * token was supplied; returns "invalid" when one was supplied but does not
 * match an approved member.
 */
async function resolveFeedUser(token: string | null) {
  if (!token) return null;

  const user = await prisma.user.findUnique({
    where: { calendarFeedToken: token },
    select: {
      status: true,
      tierLevel: true,
      userRoles: { select: { role: { select: { slug: true } } } },
    },
  });

  if (!user || user.status !== "APPROVED") return "invalid" as const;

  return {
    tierLevel: user.tierLevel,
    roleSlugs: user.userRoles.map((ur) => ur.role.slug),
  };
}

export async function GET(req: NextRequest) {
  const feedUser = await resolveFeedUser(req.nextUrl.searchParams.get("token"));

  // A token that does not match an approved member is reported as not found
  // rather than falling back to the public feed, so a stale or guessed token
  // is obvious to whoever is using it.
  if (feedUser === "invalid") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const [allEvents, siteInfo, timezone] = await Promise.all([
    prisma.calendarEvent.findMany({
      orderBy: { startDate: "asc" },
      include: { project: { select: { targetRoleSlugs: true, targetMinTierLevel: true } } },
    }),
    getSiteInfo(),
    getSiteTimezone(),
  ]);

  // With a valid token, publish exactly what that member can see on the
  // calendar page: the project gate layered with the event's own targeting.
  // Without one the feed is unauthenticated, so publish only events that are
  // not targeted at all — which keeps existing public subscriptions working
  // for open events while no longer leaking restricted ones.
  const events = feedUser
    ? feedUser.tierLevel >= SYSTEM_LEVELS.ADMIN
      ? allEvents
      : allEvents.filter((e) => canAccessProjectArtifact(feedUser, e, e.project))
    : allEvents.filter(
        (e) =>
          e.targetRoleSlugs.length === 0 &&
          e.targetMinTierLevel == null &&
          (!e.project ||
            (e.project.targetRoleSlugs.length === 0 && e.project.targetMinTierLevel == null)),
      );

  const domain = process.env.AUTH_URL?.replace(/^https?:\/\//, "") ?? "localhost";

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//${escapeIcal(siteInfo.name)}//Events//EN`,
    `X-WR-CALNAME:${escapeIcal(siteInfo.name)}`,
    `X-WR-TIMEZONE:${timezone}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  for (const event of events) {
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${event.id}@${domain}`);
    lines.push(`DTSTAMP:${formatUtc(event.updatedAt)}`);

    if (event.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${formatDateOnly(event.startDate, timezone)}`);
      lines.push(`DTEND;VALUE=DATE:${formatDateOnly(event.endDate, timezone)}`);
    } else {
      lines.push(`DTSTART;TZID=${timezone}:${formatInTimezone(event.startDate, timezone)}`);
      lines.push(`DTEND;TZID=${timezone}:${formatInTimezone(event.endDate, timezone)}`);
    }

    lines.push(`SUMMARY:${escapeIcal(event.title)}`);

    if (event.description) {
      lines.push(`DESCRIPTION:${escapeIcal(event.description)}`);
    }
    if (event.location) {
      lines.push(`LOCATION:${escapeIcal(event.location)}`);
    }

    if (event.recurrence) {
      const rrule = recurrenceToRRule(event.recurrence);
      if (rrule) {
        let rule = rrule;
        if (event.recurrenceEnd) {
          rule += `;UNTIL=${formatInTimezone(event.recurrenceEnd, timezone)}`;
        }
        lines.push(rule);
      }
    }

    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  const ical = lines.join("\r\n");

  return new NextResponse(ical, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": "attachment; filename=calendar.ics",
      // A personal feed must never be cached by a shared proxy.
      "Cache-Control": feedUser ? "private, no-store" : "public, max-age=300",
    },
  });
}
