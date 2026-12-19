import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, SESSION_COOKIE, adminAllowed, listenerAllowed } from "@/lib/auth";

/** Hosts that serve a duplicate copy of the site (Render's own URL). Pages there get noindex. */
function isMirrorHost(request: NextRequest) {
  const hosts = [request.headers.get("x-forwarded-host"), request.headers.get("host"), request.nextUrl.host];
  return hosts.some((h) => (h ?? "").split(",")[0].trim().toLowerCase().split(":")[0].endsWith(".onrender.com"));
}

export async function proxy(request: NextRequest) {
  const response = await route(request);
  // Header only: never redirects, so /stream, /api/*, Cast and the app keep working on any host.
  if (isMirrorHost(request)) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  else if (request.nextUrl.pathname.startsWith("/admin")) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

async function route(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (
    path.startsWith("/_next") ||
    path === "/favicon.ico" ||
    path === "/logo.jpg" ||
    path === "/icon.png" ||
    path === "/icon-192.png" ||
    path === "/icon-512.png" ||
    path.startsWith("/apple-icon") ||
    path === "/manifest.webmanifest" ||
    path === "/api/auth" ||
    path === "/api/admin/login" ||
    path === "/api/health"
  ) {
    return NextResponse.next();
  }

  if (path.startsWith("/api/admin")) {
    const allowed = await adminAllowed(request.cookies.get(ADMIN_COOKIE)?.value);
    if (!allowed) {
      return NextResponse.json({ error: "The song library is locked.", code: "admin" }, { status: 401 });
    }
    return NextResponse.next();
  }

  if (path.startsWith("/admin")) return NextResponse.next();

  // The Cast receiver may preflight /stream without the listener cookie.
  if (request.method === "OPTIONS" && path === "/stream") return NextResponse.next();

  const needsListener =
    path.startsWith("/api/now") ||
    path.startsWith("/api/requests") ||
    path.startsWith("/api/vote") ||
    path.startsWith("/api/callin") ||
    path.startsWith("/api/media") ||
    path.startsWith("/api/library") ||
    path.startsWith("/music/") ||
    path === "/stream";

  if (needsListener) {
    const adminPreview = path.startsWith("/api/library") && (await adminAllowed(request.cookies.get(ADMIN_COOKIE)?.value));
    if (!adminPreview && !listenerAllowed(request.cookies.get(SESSION_COOKIE)?.value)) {
      return NextResponse.json({ error: "This station is locked.", code: "locked" }, { status: 401 });
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
