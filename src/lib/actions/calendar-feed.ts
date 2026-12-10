"use server";

import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { revalidatePath } from "next/cache";

async function requireApprovedMember() {
  const session = await auth();
  if (!session?.user?.id || session.user.status !== "APPROVED") {
    throw new Error("Unauthorized");
  }
  return session.user;
}

/** 32 bytes of entropy, URL-safe so it can live in a query string. */
function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Create the member's personal calendar feed token, or return the existing one.
 * Kept separate from regeneration so that simply viewing the profile never
 * invalidates a subscription the member already set up.
 */
export async function createCalendarFeedToken(): Promise<string> {
  const user = await requireApprovedMember();

  const existing = await prisma.user.findUnique({
    where: { id: user.id },
    select: { calendarFeedToken: true },
  });
  if (existing?.calendarFeedToken) return existing.calendarFeedToken;

  const token = newToken();
  await prisma.user.update({
    where: { id: user.id },
    data: { calendarFeedToken: token },
  });

  revalidatePath("/profile");
  revalidatePath("/calendar");
  return token;
}

/**
 * Replace the token, invalidating any calendar app still subscribed with the
 * old one. For when a member has shared the URL by accident.
 */
export async function regenerateCalendarFeedToken(): Promise<string> {
  const user = await requireApprovedMember();

  const token = newToken();
  await prisma.user.update({
    where: { id: user.id },
    data: { calendarFeedToken: token },
  });

  revalidatePath("/profile");
  revalidatePath("/calendar");
  return token;
}
