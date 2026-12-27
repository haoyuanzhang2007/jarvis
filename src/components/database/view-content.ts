"use client";

import { lazy } from "react";

// One Suspense boundary in the client-only database surface owns these
// views. Keep the current content visible until the next renderer is ready.
const schedule = () => import("./timeline-chart-views");
const canvas = () => import("./database-canvas");
const feed = () => import("./feed-view");
const map = () => import("./map-view");
const builder = () => import("./form-builder");
const form = () => import("./form-view");

export const LazyFeed = lazy(feed);
export const LazyDatabaseCanvas = lazy(canvas);
export const LazyCalendarView = lazy(async () => ({ default: (await schedule()).CalendarView }));
export const LazyTimelineView = lazy(async () => ({ default: (await schedule()).TimelineView }));
export const LazyChartView = lazy(async () => ({ default: (await schedule()).ChartView }));
export const LazyMapView = lazy(async () => ({ default: (await map()).MapView }));
export const FormBuilder = lazy(async () => ({ default: (await builder()).FormBuilder }));
export const LazyFormView = lazy(async () => ({ default: (await form()).FormView }));

export function warmView(type: string, editable: boolean) {
  let load: (() => Promise<unknown>) | undefined;
  switch (type) {
    case "TIMELINE":
    case "CALENDAR":
    case "CHART":
      load = schedule;
      break;
    case "FEED":
      load = feed;
      break;
    case "DASHBOARD":
    case "CUSTOM":
      load = canvas;
      break;
    case "MAP":
      load = map;
      break;
    case "FORM":
      load = editable ? builder : form;
  }
  // Hover only fetches code. A failed hint can retry on the actual switch.
  void load?.().catch(() => {});
}
