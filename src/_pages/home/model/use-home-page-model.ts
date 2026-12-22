'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Post } from '@/entities/post';
import {
  getMapPinMarkerImage,
  invalidateMapPinTilesAt,
  type MapPinItem as MapPin,
} from '@/entities/map-pin';
import { useRequireAuth } from '@/features/login-required';
import { useCurrentUserQuery } from '@/features/user-profile';
import { useSnackbarStore } from '@/shared/model/stores/snackbar-store';
import type { MapCoordinate } from '@/shared/types/common';
import type { MapMarker, MapRef, MapViewport, MapViewportChangeSource } from '@/shared/ui/map';

import { useMapPinsQuery } from '@/_pages/home/api/map-pins';
import { useNearbyPostsQuery } from '@/_pages/home/api/nearby-posts';
import type { SelectedPost } from '@/_pages/home/model/home-types';
import { createMapPinMoveTracker } from '@/_pages/home/model/map-pin-move-tracker';
import { useHomeCompanionModel } from '@/_pages/home/model/use-home-companion-model';
import { useHomeCommunityModel } from '@/_pages/home/model/use-home-community-model';

const POST_LOCATION_ROUTE = '/post/create/location';

function getPostMarkerId(post: Pick<Post, 'type' | 'id'> | MapPin) {
  return `${post.type}-${post.id}`;
}

function getPositionedPost(post: Post, mapPins: readonly MapPin[]): SelectedPost | null {
  const mapPin = mapPins.find((pin) => getPostMarkerId(pin) === getPostMarkerId(post));

  return mapPin
    ? {
        id: post.id,
        position: { lat: mapPin.lat, lng: mapPin.lng },
        summary: post,
        type: post.type,
      }
    : null;
}

export function useHomePageModel() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { requireAuth } = useRequireAuth();
  const [selectedPost, setSelectedPost] = useState<SelectedPost | null>(null);
  const [userLocation, setUserLocation] = useState<MapCoordinate | null>(null);
  // 조회에 쓰는 범위. 서버를 보호하기 위해 디바운스를 거친 뒤 바뀐다.
  const [mapViewport, setMapViewport] = useState<MapViewport | null>(null);
  // 화면에 그리는 범위. 이동이 끝나면 바로 바뀌어, 캐시된 핀을 디바운스 없이 보여준다.
  const [displayViewport, setDisplayViewport] = useState<MapViewport | null>(null);
  const mapRef = useRef<MapRef>(null);
  const [mapPinMoveTracker] = useState(() => createMapPinMoveTracker(queryClient));

  const currentUserQuery = useCurrentUserQuery();
  const mapPinsQuery = useMapPinsQuery(displayViewport, mapViewport);
  const nearbyPostsQuery = useNearbyPostsQuery(userLocation, mapViewport);
  const companionModel = useHomeCompanionModel({ requireAuth, selectedPost });
  const communityModel = useHomeCommunityModel({ requireAuth, selectedPost });
  const { onClose: onCompanionClose, onRetry: onCompanionRetry } = companionModel;
  const { onClose: onCommunityClose, onRetry: onCommunityRetry } = communityModel;

  const mapPins = useMemo(() => mapPinsQuery.pins ?? [], [mapPinsQuery.pins]);
  const nearbyPosts = useMemo(
    () => nearbyPostsQuery.data?.pages.flatMap((page) => page.data.items) ?? [],
    [nearbyPostsQuery.data],
  );
  const mapMarkers = useMemo(
    () =>
      mapPins.map((pin) => ({
        id: getPostMarkerId(pin),
        image: getMapPinMarkerImage(pin.type === 'COMPANION' ? 'accompany' : 'community'),
        position: { lat: pin.lat, lng: pin.lng },
        title: `${pin.type === 'COMPANION' ? '동행모집' : '커뮤니티'} 게시글 ${pin.id}`,
      })),
    [mapPins],
  );

  const selectedDetail = (() => {
    if (selectedPost?.type === 'COMPANION') {
      return companionModel.detail;
    }

    if (selectedPost?.type === 'COMMUNITY') {
      return communityModel.detail;
    }

    return null;
  })();
  const selectedDetailState = (() => {
    if (selectedPost?.type === 'COMPANION') {
      return companionModel.detailState;
    }

    if (selectedPost?.type === 'COMMUNITY') {
      return communityModel.detailState;
    }

    return null;
  })();
  const selectedDetailIsNotFound = selectedDetailState?.isNotFound ?? false;

  const mapPinsLimitExceeded = mapPinsQuery.isLimitExceeded;
  const mapPinsLimitExceededKey = mapPinsQuery.limitExceededKey;
  const mapPinsZoomedOutTooFar = mapPinsQuery.isZoomedOutTooFar;

  useEffect(() => {
    if (!mapPinsLimitExceeded) {
      return;
    }

    useSnackbarStore.getState().showSnackbar('핀이 너무 많아요. 지도를 확대해 주세요.', 'default');
  }, [mapPinsLimitExceeded, mapPinsLimitExceededKey]);

  useEffect(() => {
    if (!mapPinsZoomedOutTooFar) {
      return;
    }

    useSnackbarStore.getState().showSnackbar('지도를 확대하면 핀을 볼 수 있어요.', 'default');
  }, [mapPinsZoomedOutTooFar]);

  useEffect(() => {
    if (!selectedPost || !selectedDetailIsNotFound) {
      return;
    }

    // 캐시에만 남아 있는 핀이므로, 그 핀이 속한 타일을 다시 조회해 지도에서 사라지게 한다.
    void invalidateMapPinTilesAt(queryClient, selectedPost.position);
  }, [queryClient, selectedDetailIsNotFound, selectedPost]);

  const handleMarkerClick = useCallback(
    (marker: MapMarker) => {
      const mapPin = mapPins.find((pin) => getPostMarkerId(pin) === String(marker.id));
      const summary = nearbyPosts.find(
        (nearbyPost) => getPostMarkerId(nearbyPost) === String(marker.id),
      );

      if (!mapPin) {
        return;
      }

      setSelectedPost({
        id: mapPin.id,
        position: { lat: mapPin.lat, lng: mapPin.lng },
        summary,
        type: mapPin.type,
      });
    },
    [mapPins, nearbyPosts],
  );

  const handlePostClick = useCallback(
    (post: Post) => {
      const nextPost = getPositionedPost(post, mapPins);

      if (nextPost) {
        setSelectedPost(nextPost);
      }
    },
    [mapPins],
  );

  useEffect(() => () => mapPinMoveTracker.stop(), [mapPinMoveTracker]);

  const handleMapViewportChange = useCallback(
    (viewport: MapViewport, source: MapViewportChangeSource = 'initial') => {
      // 요청이 나가기 전의 캐시 상태를 봐야 하므로 범위를 바꾸기 전에 기록한다.
      mapPinMoveTracker.onChange(viewport, source);
      setMapViewport(viewport);
      setDisplayViewport(viewport);
    },
    [mapPinMoveTracker],
  );

  const handleMapViewportSettle = useCallback(
    (viewport: MapViewport) => {
      mapPinMoveTracker.onSettle(viewport);
      setDisplayViewport(viewport);
    },
    [mapPinMoveTracker],
  );

  const handleUserLocationChange = useCallback((coordinate: MapCoordinate) => {
    setUserLocation(coordinate);
    setMapViewport(null);
    setDisplayViewport(null);
  }, []);

  const handleCurrentLocation = useCallback(() => {
    mapRef.current?.requestCurrentLocation();
  }, []);

  const handlePostCreate = useCallback(() => {
    requireAuth(() => router.push(POST_LOCATION_ROUTE));
  }, [requireAuth, router]);

  const handleDetailModalChange = useCallback(
    (open: boolean) => {
      if (!open) {
        onCommunityClose();
        onCompanionClose();
        setSelectedPost(null);
      }
    },
    [onCommunityClose, onCompanionClose],
  );

  const handleLoadMorePosts = useCallback(() => {
    if (
      !nearbyPostsQuery.hasNextPage ||
      nearbyPostsQuery.isError ||
      nearbyPostsQuery.isFetchingNextPage
    ) {
      return;
    }

    void nearbyPostsQuery.fetchNextPage();
  }, [nearbyPostsQuery]);

  const handleRetryNearbyPosts = useCallback(() => {
    void nearbyPostsQuery.refetch();
  }, [nearbyPostsQuery]);

  const handleRetryMapPins = useCallback(() => {
    void mapPinsQuery.refetch();
  }, [mapPinsQuery]);

  const handleRetrySelectedDetail = useCallback(() => {
    if (selectedPost?.type === 'COMPANION') {
      onCompanionRetry();
    }

    if (selectedPost?.type === 'COMMUNITY') {
      onCommunityRetry();
    }
  }, [onCommunityRetry, onCompanionRetry, selectedPost?.type]);

  return {
    currentUser: currentUserQuery.data?.data,
    map: {
      center: selectedPost?.position,
      markers: mapMarkers,
      onMarkerClick: handleMarkerClick,
      onUserLocationChange: handleUserLocationChange,
      onViewportChange: handleMapViewportChange,
      onViewportSettle: handleMapViewportSettle,
    },
    mapRef,
    mapControls: {
      onCreatePost: handlePostCreate,
      onCurrentLocation: handleCurrentLocation,
    },
    mapPinsError: {
      isError: mapPinsQuery.isError,
      onRetry: handleRetryMapPins,
    },
    mapPinsStatus: {
      isFetching: mapPinsQuery.isFetching,
      isLimitExceeded: mapPinsQuery.isLimitExceeded,
      isShowingPreviousRange: mapPinsQuery.isShowingPreviousRange,
    },
    nearbyPosts: {
      hasNextPage: nearbyPostsQuery.hasNextPage,
      isError: nearbyPostsQuery.isError,
      isFetchingNextPage: nearbyPostsQuery.isFetchingNextPage,
      isLoading: nearbyPostsQuery.isPending,
      onCreatePost: handlePostCreate,
      onLoadMore: handleLoadMorePosts,
      onPostClick: handlePostClick,
      onRetry: handleRetryNearbyPosts,
      open: selectedPost === null,
      posts: nearbyPosts,
    },
    postDetailModal: {
      commentProps: communityModel.commentProps,
      companionProps: companionModel.companionProps,
      detailError: selectedDetailState?.isError ?? false,
      detailLoading: selectedDetailState?.isLoading ?? false,
      onOpenChange: handleDetailModalChange,
      onRetry: handleRetrySelectedDetail,
      post: selectedPost,
      postDetail: selectedDetail,
      postNotFound: selectedDetailIsNotFound,
    },
    postNotFoundDialog: {
      onOpenChange: handleDetailModalChange,
      open: selectedPost !== null && selectedDetailIsNotFound,
    },
  };
}
