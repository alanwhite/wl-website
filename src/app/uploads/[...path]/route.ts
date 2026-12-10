import { NextRequest, NextResponse } from "next/server";
import { readFile } from "fs/promises";
import { existsSync, statSync } from "fs";
import path from "path";
import { auth } from "@/lib/auth";
import { isAdmin } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import {
  canAccessProjectArtifact,
  canManageMembers,
  getMemberManagerRoles,
} from "@/lib/config";

const UPLOAD_BASE = path.join(process.cwd(), "uploads");

/**
 * Subdirectories holding genuinely public assets: site branding, hero images
 * and media used on public pages. Everything else under uploads/ is private
 * and must be authorised below — unknown prefixes are denied, so a new kind
 * of upload is private until it is deliberately listed here.
 */
const PUBLIC_SUBDIRS = new Set(["branding", "hero", "media"]);

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".txt": "text/plain",
};

type Access = { allowed: true; isPublic: boolean } | { allowed: false };

const DENY: Access = { allowed: false };

/**
 * Library documents are gated by their category's targeting, layered with the
 * project gate when the category belongs to a project — the same rule the
 * library pages apply via canAccessProjectArtifact.
 */
async function authoriseLibraryDocument(relativePath: string): Promise<Access> {
  const session = await auth();
  if (!session?.user) return DENY;

  const doc = await prisma.libraryDocument.findFirst({
    where: { filePath: relativePath },
    select: {
      category: {
        select: {
          targetRoleSlugs: true,
          targetMinTierLevel: true,
          project: { select: { targetRoleSlugs: true, targetMinTierLevel: true } },
        },
      },
    },
  });

  // No matching document — an orphaned file on disk is not served.
  if (!doc) return DENY;

  if (isAdmin(session.user)) return { allowed: true, isPublic: false };

  return canAccessProjectArtifact(session.user, doc.category, doc.category.project)
    ? { allowed: true, isPublic: false }
    : DENY;
}

/**
 * Registration documents are written to the uploads root by submitRegistration,
 * so any root-level file is treated as one: only member managers and admins may
 * read it.
 */
async function authoriseRegistrationDocument(): Promise<Access> {
  const session = await auth();
  if (!session?.user) return DENY;

  const managerRoles = await getMemberManagerRoles();
  return canManageMembers(session.user, managerRoles)
    ? { allowed: true, isPublic: false }
    : DENY;
}

async function authorise(segments: string[]): Promise<Access> {
  if (segments.length === 1) return authoriseRegistrationDocument();

  const [subdir, ...rest] = segments;

  if (PUBLIC_SUBDIRS.has(subdir)) return { allowed: true, isPublic: true };
  if (subdir === "library") return authoriseLibraryDocument(rest.join("/"));

  // Default deny: an unrecognised subdirectory is never served.
  return DENY;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path: segments } = await params;

  if (segments.length === 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Reject traversal and empty segments before touching the filesystem.
  if (segments.some((s) => !s || s === "." || s === "..")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const filePath = path.join(UPLOAD_BASE, ...segments);
  if (!filePath.startsWith(UPLOAD_BASE + path.sep)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const access = await authorise(segments);
  // Denials are reported as 404 so the feed does not confirm which private
  // files exist — registration filenames are only semi-random.
  if (!access.allowed) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? "application/octet-stream";

  const buffer = await readFile(filePath);
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Cache-Control": access.isPublic
      ? "public, max-age=31536000, immutable"
      : "private, no-store",
  };

  // SVGs can contain embedded JavaScript — sandbox them
  if (ext === ".svg") {
    headers["Content-Security-Policy"] = "sandbox";
    headers["Content-Disposition"] = "inline; filename=\"image.svg\"";
  }

  return new NextResponse(buffer, { headers });
}
