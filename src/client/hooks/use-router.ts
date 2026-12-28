import { useState, useEffect, useCallback } from "preact/hooks";
import { shouldRedirectToScheduleOffline } from "../offline";
import type { View } from "../types";

export interface RouteState {
  view: View;
  id: string | null;
}

const VIEW_ROUTES: Record<string, View> = {
  "": "dashboard",
  "dashboard": "dashboard",
  "schedule": "schedule",
  "jobs": "jobs",
  "orders": "orders",
  "finance": "finance",
  "customers": "customers",
  "assets": "assets",
  "technicians": "technicians",
  "providers": "providers",
  "services": "services",
  "invoices": "invoices",
  "materials": "materials",
};

function parseRoute(path: string): RouteState {
  const clean = path.replace(/^\/+|\/+$/g, "");
  const segments = clean.split("/");
  const viewKey = segments[0] || "";
  const view = VIEW_ROUTES[viewKey] || "dashboard";
  const id = segments[1] || null;
  return { view, id };
}

export function useRouter() {
  const [route, setRoute] = useState<RouteState>(() => {
    if (shouldRedirectToScheduleOffline(window.location.pathname, !navigator.onLine)) {
      window.history.replaceState(null, "", "/schedule");
      return parseRoute("/schedule");
    }
    return parseRoute(window.location.pathname);
  });

  const navigate = useCallback((to: string) => {
    window.history.pushState(null, "", to);
    setRoute(parseRoute(to));
  }, []);

  const replace = useCallback((to: string) => {
    window.history.replaceState(null, "", to);
    setRoute(parseRoute(to));
  }, []);

  useEffect(() => {
    const handler = () => setRoute(parseRoute(window.location.pathname));
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);

  return { ...route, navigate, replace };
}
