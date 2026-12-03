import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

const PROTECTED_PREFIXES = ["/dashboard", "/chart", "/signals", "/backtest", "/paper", "/settings"];

type PendingCookie = {
  name: string;
  value: string;
  options?: Parameters<NextResponse["cookies"]["set"]>[2];
};

export async function middleware(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // If Supabase isn't configured, don't crash middleware — render pages publicly.
  let user: unknown = null;
  let code: string | null = null;
  const pendingCookies: PendingCookie[] = [];

  if (supabaseUrl && supabaseKey) {
    try {
      const supabase = createServerClient(supabaseUrl, supabaseKey, {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
            cookiesToSet.forEach(({ name, value, options }) =>
              pendingCookies.push({ name, value, options })
            );
          },
        },
      });

      code = request.nextUrl.searchParams.get("code");
      if (code) {
        await supabase.auth.exchangeCodeForSession(code);
      }

      const {
        data: { user: u },
      } = await supabase.auth.getUser();
      user = u;
    } catch {
      // Never block rendering because auth couldn't be checked.
      user = null;
    }
  }

  const { pathname } = request.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some((p) => pathname.startsWith(p));

  let redirectUrl: URL | null = null;
  if (supabaseUrl && supabaseKey) {
    if (!user && isProtected) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("next", pathname);
      redirectUrl = url;
    } else if (user && (pathname === "/login" || pathname === "/register")) {
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      url.search = "";
      redirectUrl = url;
    } else if (code && pathname === "/") {
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      url.search = "";
      redirectUrl = url;
    } else if (code) {
      // PKCE code already consumed — strip it so reloads/back-navigation never
      // replay a stale code (which would fail the exchange and look like a
      // logged-out session).
      const url = request.nextUrl.clone();
      url.searchParams.delete("code");
      redirectUrl = url;
    }
  }

  const response = redirectUrl
    ? NextResponse.redirect(redirectUrl)
    : NextResponse.next({ request });
  pendingCookies.forEach(({ name, value, options }) =>
    response.cookies.set(name, value, options)
  );
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api|.*\\.(?:svg|png|jpg|jpeg|ico)$).*)"],
};
