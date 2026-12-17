import type { QueryClient } from '@tanstack/react-query';

import {
  getCachedMapPinTileResponse,
  getMapPinChildTiles,
  getMapPinTileBounds,
  getMapPinTileBoundsIntersection,
  getMapPinTileKey,
  mapPinsQueries,
  shouldSkipMapPinTileRequest,
  type MapPinsResponse,
  type MapPinTile,
} from '@/entities/map-pin';
import { sendAnalyticsEvent, sendClarityEvent } from '@/shared/analytics';
import type { MapViewport, MapViewportChangeSource } from '@/shared/ui/map';

import {
  getPrefetchCandidateTiles,
  getViewportTiles,
  toMapPinTileBounds,
} from './map-pin-prefetch-simulation';

type MoveResult = 'cached' | 'resolved' | 'failed' | 'abandoned';

type PendingMove = {
  finish: (result: MoveResult) => void;
};

/** 쓰이지 않는 쿼리 캐시가 지워지는 시간(TanStack Query 기본 gcTime)과 같게 둔다. */
const SIMULATED_CACHE_TIME_MS = 5 * 60_000;

function isSameViewport(a: MapViewport, b: MapViewport) {
  return (
    a.level === b.level &&
    a.northEast.lat === b.northEast.lat &&
    a.northEast.lng === b.northEast.lng &&
    a.southWest.lat === b.southWest.lat &&
    a.southWest.lng === b.southWest.lng
  );
}

/**
 * 인접 타일 prefetch 적용 여부를 정하기 위해 지도 이동을 기록한다 (설계문서 6.11).
 *
 * - 이동마다 처음 보는 타일이 있었는지, 그 타일의 핀을 얼마나 기다렸는지 GA 이벤트로 남긴다.
 * - 실제로 미리 받지는 않고, 이동 방향 쪽을 미리 받았다면 맞혔을 타일 수와 늘었을 요청 수를 계산한다.
 * - 위치 정보가 남지 않도록 좌표와 타일 번호는 보내지 않는다.
 */
export function createMapPinMoveTracker(queryClient: QueryClient) {
  const simulatedTiles = new Map<string, number>();
  let previousViewport: MapViewport | null = null;
  let settled: { viewport: MapViewport; at: number } | null = null;
  let pendingMove: PendingMove | null = null;

  const getState = (queryKey: readonly unknown[]) =>
    queryClient.getQueryState<MapPinsResponse>(queryKey);

  const getCachedResponse = (tile: MapPinTile) => getCachedMapPinTileResponse(queryClient, tile);

  const isSimulated = (tile: MapPinTile, now: number) => {
    const cachedAt = simulatedTiles.get(getMapPinTileKey(tile));

    return cachedAt !== undefined && now - cachedAt < SIMULATED_CACHE_TIME_MS;
  };

  /** 핀을 그릴 응답의 query key와 그 응답이 있는지. */
  type ProgressTarget = { queryKey: readonly unknown[]; isReceived: boolean };

  const toTileTarget = (tile: MapPinTile): ProgressTarget => ({
    queryKey: mapPinsQueries.tile(tile).queryKey,
    isReceived: getCachedResponse(tile) !== undefined,
  });

  /**
   * 핀을 그릴 응답을 받았거나 실패했는지.
   * 500개를 넘으면 화면에 걸친 하위 타일까지, 하위 타일도 넘치면 화면 범위로 잘라 낸 응답까지 확인한다.
   */
  const getTileProgress = (tile: MapPinTile, viewport: MapViewport, requestedAt: number) => {
    const bounds = toMapPinTileBounds(viewport);
    // 요청을 건너뛰고 하위 타일로 나눈 타일도 500개를 넘는 타일로 본다.
    const isLimitExceeded =
      getCachedResponse(tile)?.data.limit_exceeded === true ||
      shouldSkipMapPinTileRequest(queryClient, tile);
    const targets: ProgressTarget[] = isLimitExceeded
      ? getMapPinChildTiles(tile, bounds).flatMap((child) => {
          if (getCachedResponse(child)?.data.limit_exceeded !== true) {
            return [toTileTarget(child)];
          }

          const clipped = getMapPinTileBoundsIntersection(getMapPinTileBounds(child), bounds);

          if (!clipped) {
            return [];
          }

          const { queryKey } = mapPinsQueries.tileInBounds(child, clipped);

          return [{ queryKey, isReceived: queryClient.getQueryData(queryKey) !== undefined }];
        })
      : [toTileTarget(tile)];
    const missing = targets.filter((target) => !target.isReceived);

    return {
      isLimitExceeded,
      // 이번 이동 전에 실패한 기록은 세지 않는다.
      isFailed: missing.some((target) => {
        const state = getState(target.queryKey);

        return state?.status === 'error' && state.errorUpdatedAt >= requestedAt;
      }),
      isLoaded: missing.length === 0,
    };
  };

  const trackMove = (
    viewport: MapViewport,
    source: MapViewportChangeSource,
    startedAt: number,
    previous: MapViewport | null,
  ) => {
    const now = performance.now();
    const requestedAt = Date.now();
    const tiles = getViewportTiles(viewport);

    if (tiles.length === 0) {
      return;
    }

    const newTiles = tiles.filter((tile) => !getCachedResponse(tile));
    const hitTiles = newTiles.filter((tile) => isSimulated(tile, now));
    const prefetchTiles = (previous ? getPrefetchCandidateTiles(previous, viewport) : []).filter(
      (tile) => !getCachedResponse(tile) && !isSimulated(tile, now),
    );

    prefetchTiles.forEach((tile) => simulatedTiles.set(getMapPinTileKey(tile), now));

    const getProgress = () => tiles.map((tile) => getTileProgress(tile, viewport, requestedAt));
    let unsubscribe = () => {};
    const move: PendingMove = {
      finish: (result) => {
        unsubscribe();

        if (pendingMove === move) {
          pendingMove = null;
        }

        sendAnalyticsEvent('map_pin_move', {
          source,
          level: viewport.level,
          tiles: tiles.length,
          new_tiles: newTiles.length,
          prefetch_hit_tiles: hitTiles.length,
          prefetch_extra_requests: prefetchTiles.length,
          limit_exceeded: getProgress().some((progress) => progress.isLimitExceeded),
          result,
          wait_ms: result === 'cached' ? 0 : Math.round(performance.now() - startedAt),
        });
      },
    };

    if (newTiles.length > 0) {
      sendClarityEvent('map_pin_new_tile');
    }

    if (getProgress().every((progress) => progress.isLoaded)) {
      move.finish('cached');
      return;
    }

    pendingMove = move;
    unsubscribe = queryClient.getQueryCache().subscribe(() => {
      const progress = getProgress();

      if (progress.every(({ isFailed, isLoaded }) => isLoaded || isFailed)) {
        move.finish(progress.some(({ isFailed }) => isFailed) ? 'failed' : 'resolved');
      }
    });
  };

  return {
    /** 지도 이동이 끝난 시각을 기록한다. 핀을 기다린 시간은 여기서부터 잰다. */
    onSettle: (viewport: MapViewport) => {
      settled = { viewport, at: performance.now() };
    },
    /** 요청 범위가 바뀌기 직전에 부른다. 첫 화면은 이동이 아니므로 기준 범위로만 쓴다. */
    onChange: (viewport: MapViewport, source: MapViewportChangeSource) => {
      const startedAt =
        settled && isSameViewport(settled.viewport, viewport) ? settled.at : performance.now();
      const previous = previousViewport;

      settled = null;
      previousViewport = viewport;
      pendingMove?.finish('abandoned');

      if (source !== 'initial') {
        trackMove(viewport, source, startedAt, previous);
      }
    },
    /** 화면을 떠날 때 부른다. */
    stop: () => {
      pendingMove?.finish('abandoned');
    },
  };
}
