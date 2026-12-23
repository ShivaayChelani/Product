import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { ADMIN_TOKEN_COOKIE, getBackendApiBaseUrl } from "@/lib/backendUrl";

export const runtime = "nodejs";


const PROXY_TIMEOUT_MS = 55_000;

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function isSafeProxyPath(pathParts: string[]): boolean {
  if (!pathParts.length) return false;
  for (const part of pathParts) {
    if (!part || part.includes("..") || part.includes("\\") || /[\u0000-\u001f]/.test(part)) {
      return false;
    }
    try {
      const decoded = decodeURIComponent(part);
      if (decoded.includes("..") || decoded.includes("\\") || decoded.includes("/")) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

function isSameOriginMutation(request: NextRequest): boolean {
  if (!MUTATION_METHODS.has(request.method.toUpperCase())) return true;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  if (origin === "null") return false;
  try {
    return new URL(origin).origin === request.nextUrl.origin;
  } catch {
    return false;
  }
}

async function proxy(request: NextRequest, pathParts: string[]) {
  if (!isSameOriginMutation(request)) {
    return NextResponse.json({ success: false, message: "Forbidden cross-origin request" }, { status: 403 });
  }
  if (!isSafeProxyPath(pathParts)) {
    return NextResponse.json({ success: false, message: "Invalid proxy path" }, { status: 400 });
  }

  const jar = await cookies();
  const token = jar.get(ADMIN_TOKEN_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
  }

  const baseUrl = getBackendApiBaseUrl();
  const path = pathParts.join("/");
  const url = new URL(`${baseUrl}/${path}`);
  if (url.origin !== new URL(baseUrl).origin) {
    return NextResponse.json({ success: false, message: "Invalid proxy target" }, { status: 400 });
  }
  url.search = request.nextUrl.search;

  const headers = new Headers();
  headers.set("Authorization", `Bearer ${token}`);
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);

  const init: RequestInit = {
    method: request.method,
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
  };

  if (request.method !== "GET" && request.method !== "HEAD") {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > 0) init.body = buf;
  }

  let backendRes: Response;
  try {
    backendRes = await fetch(url.toString(), init);
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    return NextResponse.json(
      {
        success: false,
        message: timedOut
          ? "PalSafar API timed out. The dashboard could not reach the server — try again shortly."
          : "PalSafar API could not be reached. Please try again shortly.",
      },
      { status: timedOut ? 504 : 502 },
    );
  }

  const responseHeaders = new Headers();
  const backendContentType = backendRes.headers.get("content-type");
  if (backendContentType) responseHeaders.set("content-type", backendContentType);

  const responseBody =
    backendRes.status === 204 || backendRes.status === 205 || backendRes.status === 304
      ? null
      : backendRes.body;

  return new NextResponse(responseBody, {
    status: backendRes.status,
    headers: responseHeaders,
  });
}

type Ctx = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(request, path);
}
export async function POST(request: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(request, path);
}
export async function PUT(request: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(request, path);
}
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(request, path);
}
export async function DELETE(request: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  return proxy(request, path);
}
