"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { loadCities, type City } from "@/lib/map-places";
import {
  screenTiles,
  type Camera,
  type MapSize,
  type Point,
} from "@/lib/map-viewport";
import {
  decodeStreets,
  loadEarth,
  paintMap,
  type StreetTile,
} from "./map-drawing";

type StreetState = "offline" | "zoom" | "loading" | "streets" | "unavailable";
type Earth = Awaited<ReturnType<typeof loadEarth>>;

export function MapCanvas({
  camera,
  size,
  pins,
  streets,
  zh,
}: {
  camera: Camera;
  size: MapSize;
  pins: Point[];
  streets: boolean;
  zh: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();
  const [cities, setCities] = useState<City[]>([]);
  const [earth, setEarth] = useState<Earth>();
  const [error, setError] = useState(false);
  const memo = useRef(new Map<string, StreetTile>());
  const [state, setState] = useState<StreetState>("offline");
  const [revision, repaint] = useState(0);
  const tiles = useMemo(
    () => (streets && camera.zoom >= 6 ? screenTiles(camera, size) : []),
    [streets, camera, size],
  );
  const wanted = [...new Set(tiles.map((tile) => tile.key))].join(",");
  useEffect(() => {
    let active = true;
    void loadEarth().then(
      (data) => {
        if (active) setEarth(data);
      },
      () => {
        if (active) setError(true);
      },
    );
    void loadCities().then(
      (data) => {
        if (active) setCities(data);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const cache = memo.current;
    if (!streets) {
      setState("offline");
      cache.clear();
      return;
    }
    if (!wanted) {
      setState("zoom");
      return;
    }
    const list = wanted.split(",");
    const queue = list.filter((key) => !cache.has(key));
    for (const key of list) {
      const tile = cache.get(key);
      if (tile) {
        cache.delete(key);
        cache.set(key, tile);
      }
    }
    if (!queue.length) {
      setState("streets");
      return;
    }
    let failed = false;
    setState("loading");
    const controller = new AbortController();
    const { signal } = controller;
    async function work() {
      while (!signal.aborted) {
        const next = queue.shift();
        if (!next) return;
        try {
          const response = await fetch("/api/maps/" + next, {
            headers: { "x-latent-map": "streets" },
            referrerPolicy: "no-referrer",
            signal,
          });
          if (!response.ok) throw new Error();
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (signal.aborted) return;
          const data = decodeStreets(bytes, Number(next.split("/")[0]));
          cache.set(next, data);
          while (cache.size > Math.max(40, list.length))
            cache.delete(cache.keys().next().value!);
          repaint((v) => v + 1);
        } catch {
          if (signal.aborted) return;
          failed = true;
        }
      }
    }
    // Delay network work until the pan/zoom settles. A continuous gesture
    // shouldn't request every intermediate screen.
    const start = window.setTimeout(() => {
      void Promise.all(
        Array.from({ length: Math.min(4, queue.length) }, work),
      ).then(() => {
        if (!signal.aborted) setState(failed ? "unavailable" : "streets");
      });
    }, 140);
    return () => {
      window.clearTimeout(start);
      controller.abort();
    };
  }, [streets, wanted]);

  useLayoutEffect(() => {
    if (canvas.current)
      paintMap(
        canvas.current,
        camera,
        size,
        pins,
        earth,
        cities,
        tiles,
        memo.current,
        resolvedTheme === "dark",
        zh,
      );
  }, [camera, size, pins, cities, earth, tiles, revision, resolvedTheme, zh]);

  return (
    <>
      <canvas ref={canvas} aria-hidden className="db-map-canvas" />
      {state === "loading" && (
        <span className="map-loading" role="status">
          <span className="sr-only">
            {zh ? "正在加载街道…" : "Loading street details…"}
          </span>
        </span>
      )}
      {((error && state !== "streets") ||
        state === "zoom" ||
        state === "unavailable") && (
        <div role="status" className="map-message">
          {error
            ? zh
              ? "底图暂时不可用"
              : "Basemap unavailable"
            : state === "zoom"
              ? zh
                ? "放大以显示街道"
                : "Zoom in for streets"
              : zh
                ? "街道加载失败，保留离线底图"
                : "Some street details unavailable · Offline map retained"}
        </div>
      )}
      <div className="map-credit" data-map-control>
        <a
          href="https://www.naturalearthdata.com/"
          rel="noopener noreferrer"
          target="_blank"
        >
          Natural Earth
        </a>
        {streets && (
          <>
            <span> · </span>
            <a
              href="https://openfreemap.org/"
              rel="noopener noreferrer"
              target="_blank"
            >
              OpenFreeMap
            </a>{" "}
            <a
              href="https://www.openmaptiles.org/"
              rel="noopener noreferrer"
              target="_blank"
            >
              © OpenMapTiles
            </a>
            {" · "}
            <a
              href="https://www.openstreetmap.org/copyright"
              rel="noopener noreferrer"
              target="_blank"
            >
              © OpenStreetMap
            </a>
          </>
        )}
      </div>
    </>
  );
}
