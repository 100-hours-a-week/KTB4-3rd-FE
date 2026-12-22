import { http, HttpResponse } from 'msw';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoginRequiredProvider, SnackbarProvider } from '@/_app/providers';
import { HomePage } from '@/_pages/home';
import { useAuthStore } from '@/entities/auth';
import { getMapPinTileBounds, getMapPinTilesForBounds } from '@/entities/map-pin';
import { MOCK_ACCESS_TOKEN } from '@/shared/api/mocks/mock-utils';
import { server } from '@/shared/api/mocks/server';
import { useSnackbarStore } from '@/shared/model/stores/snackbar-store';
import type { MapCoordinate } from '@/shared/types/common';
import type { MapMarker, MapViewport, MapViewportChangeSource } from '@/shared/ui/map';

const navigation = vi.hoisted(() => ({
  push: vi.fn<(path: string) => void>(),
}));

const mapControls = vi.hoisted(() => ({
  requestCurrentLocation: vi.fn<() => void>(),
}));

const mapHarness = vi.hoisted(() => ({
  markerCounts: [] as number[],
  onUserLocationChange: null as ((coordinate: MapCoordinate) => void) | null,
  onViewportChange: null as
    | ((viewport: MapViewport, source?: MapViewportChangeSource) => void)
    | null,
  onViewportSettle: null as ((viewport: MapViewport) => void) | null,
}));

const analytics = vi.hoisted(() => ({
  sendAnalyticsEvent: vi.fn<(name: string, params?: Record<string, unknown>) => void>(),
  sendClarityEvent: vi.fn<(name: string) => void>(),
}));

vi.mock('@/shared/analytics', () => analytics);

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: navigation.push }),
}));

type MockMapProps = {
  children?: ReactNode;
  markers?: readonly MapMarker[];
  onMarkerClick?: (marker: MapMarker) => void;
  onUserLocationChange?: (coordinate: MapCoordinate) => void;
  onViewportChange?: (viewport: MapViewport, source?: MapViewportChangeSource) => void;
  onViewportSettle?: (viewport: MapViewport) => void;
};

type MockMapRef = {
  requestCurrentLocation: () => void;
};

class MockIntersectionObserver {
  static callbacks: IntersectionObserverCallback[] = [];

  static trigger() {
    for (const callback of MockIntersectionObserver.callbacks) {
      callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    }
  }

  constructor(callback: IntersectionObserverCallback) {
    MockIntersectionObserver.callbacks.push(callback);
  }

  observe() {}

  disconnect() {}
}

vi.mock('@/shared/ui/map', () => ({
  Map: forwardRef<MockMapRef, MockMapProps>(
    (
      {
        children,
        markers = [],
        onMarkerClick,
        onUserLocationChange,
        onViewportChange,
        onViewportSettle,
      },
      ref,
    ) => {
      useImperativeHandle(ref, () => mapControls, []);
      mapHarness.markerCounts.push(markers.length);

      useEffect(() => {
        Object.assign(mapHarness, {
          onUserLocationChange: onUserLocationChange ?? null,
          onViewportChange: onViewportChange ?? null,
          onViewportSettle: onViewportSettle ?? null,
        });
      }, [onUserLocationChange, onViewportChange, onViewportSettle]);

      useEffect(() => {
        onUserLocationChange?.({ lat: 37.3945, lng: 127.1112 });
        // 레벨 9(타일 줌 11)에서 기본 mock 핀 두 개가 모두 들어가는 타일 1개 범위
        onViewportChange?.({
          level: 9,
          northEast: { lat: 37.6, lng: 127.2 },
          northWest: { lat: 37.6, lng: 127 },
          southEast: { lat: 37.3, lng: 127.2 },
          southWest: { lat: 37.3, lng: 127 },
        });
      }, [onUserLocationChange, onViewportChange]);

      return (
        <div data-testid="map">
          {markers.map((marker) => (
            <button
              aria-label={marker.title}
              data-testid={`map-marker-${marker.id}`}
              key={marker.id}
              onClick={() => onMarkerClick?.(marker)}
              type="button"
            />
          ))}
          {children}
        </div>
      );
    },
  ),
  MyLocationButton: ({
    className,
    onClick,
  }: Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'onClick'>) => (
    <button aria-label="현재 위치로 이동" className={className} onClick={onClick} type="button" />
  ),
}));

afterEach(() => {
  cleanup();
  MockIntersectionObserver.callbacks = [];
  navigation.push.mockReset();
  mapControls.requestCurrentLocation.mockReset();
  analytics.sendAnalyticsEvent.mockReset();
  analytics.sendClarityEvent.mockReset();
  mapHarness.markerCounts = [];
  mapHarness.onUserLocationChange = null;
  mapHarness.onViewportChange = null;
  mapHarness.onViewportSettle = null;
  useAuthStore.getState().clearTokens();
  useSnackbarStore.getState().reset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
});

function renderHomePage() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <SnackbarProvider>
          <LoginRequiredProvider>
            <HomePage />
          </LoginRequiredProvider>
        </SnackbarProvider>
      </QueryClientProvider>,
    ),
  };
}

describe('HomePage', () => {
  it('로그인한 사용자의 프로필 이미지를 홈 Avatar에 표시한다', async () => {
    useAuthStore.getState().setAccessToken(MOCK_ACCESS_TOKEN);

    renderHomePage();

    await waitFor(() => {
      expect(screen.getByRole('img', { name: '프로필' })).toHaveAttribute(
        'src',
        'https://cdn.moyeota.app/profile/15.jpg',
      );
    });
  });

  it('홈 헤더 프로필 이미지 로드에 실패하면 기본 Avatar를 표시한다', async () => {
    useAuthStore.getState().setAccessToken(MOCK_ACCESS_TOKEN);

    renderHomePage();

    const avatar = await screen.findByRole('img', { name: '프로필' });
    fireEvent.error(avatar);

    expect(avatar).toHaveAttribute('src', expect.stringContaining('/avatars/avatar-default.svg'));
  });

  it('비로그인 사용자는 로그인하기 버튼을 표시하고 로그인 페이지로 이동한다', async () => {
    const user = userEvent.setup();

    renderHomePage();

    await user.click(screen.getByRole('button', { name: '로그인하기' }));

    expect(navigation.push).toHaveBeenCalledWith('/login');
  });

  it('로그인한 사용자가 아바타를 클릭하면 사용자 메뉴를 연다', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAccessToken(MOCK_ACCESS_TOKEN);

    renderHomePage();

    await user.click(await screen.findByRole('button', { name: '프로필 메뉴 열기' }));

    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '프로필' })).toBeInTheDocument();
  });

  it('지도, 글쓰기 버튼, 바텀시트, 하단 네비게이션을 조합한다', () => {
    renderHomePage();

    expect(screen.getByTestId('map')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: '현재 위치' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { hidden: true, name: '글쓰기' })).toBeInTheDocument();
    expect(screen.getByTestId('home-map-controls')).toHaveClass(
      'fixed',
      'z-40',
      'pointer-events-none',
    );
    expect(screen.getByRole('button', { hidden: true, name: '현재 위치로 이동' })).toHaveClass(
      'pointer-events-auto',
    );
    expect(screen.getByRole('heading', { name: '근처 핀 게시글' })).toBeInTheDocument();
    const bottomNav = screen.getByRole('navigation', { hidden: true, name: '주요 메뉴' });

    expect(bottomNav).toBeInTheDocument();
    expect(bottomNav).toHaveClass('!fixed', '!max-w-[393px]', '!-translate-x-1/2');
  });

  it('글쓰기 버튼을 누르면 게시글 등록 위치선택 화면으로 이동한다', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAccessToken('mock-access-token');

    renderHomePage();

    await user.click(screen.getByRole('button', { hidden: true, name: '글쓰기' }));

    expect(navigation.push).toHaveBeenCalledWith('/post/create/location');
  });

  it('혼잡도 토글을 누르면 혼잡도 페이지로 이동한다', async () => {
    vi.useFakeTimers();

    renderHomePage();

    fireEvent.click(screen.getByRole('button', { name: '혼잡도' }));

    expect(screen.getByRole('button', { name: '혼잡도' })).toHaveAttribute('aria-pressed', 'true');
    expect(navigation.push).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(200);
    });

    expect(navigation.push).toHaveBeenCalledWith('/congestion');
  });

  it('현재 위치 버튼을 누르면 지도에 현재 위치 조회를 요청한다', async () => {
    const user = userEvent.setup();

    renderHomePage();

    await user.click(screen.getByRole('button', { hidden: true, name: '현재 위치로 이동' }));

    expect(mapControls.requestCurrentLocation).toHaveBeenCalledOnce();
  });

  it('지도 핀 API 응답을 지도 마커로 렌더링한다', async () => {
    renderHomePage();

    expect(await screen.findByTestId('map-marker-COMPANION-10')).toBeInTheDocument();
    expect(screen.getByTestId('map-marker-COMMUNITY-88')).toBeInTheDocument();
  });

  it('새 타일의 핀을 조회하는 동안 Map에 전달하는 마커를 비우지 않는다', async () => {
    const [homeTile] = getMapPinTilesForBounds(
      { sw_lat: 37.3, sw_lng: 127, ne_lat: 37.6, ne_lng: 127.2 },
      9,
    );
    const eastEdge = getMapPinTileBounds(homeTile).ne_lng;
    // 기존 타일과 동쪽 타일에 걸친 화면
    const nextViewport: MapViewport = {
      level: 9,
      northEast: { lat: 37.6, lng: eastEdge + 0.05 },
      northWest: { lat: 37.6, lng: eastEdge - 0.05 },
      southEast: { lat: 37.3, lng: eastEdge + 0.05 },
      southWest: { lat: 37.3, lng: eastEdge - 0.05 },
    };
    let releaseEastTile!: () => void;
    const eastTile = new Promise<void>((resolve) => {
      releaseEastTile = resolve;
    });

    server.use(
      http.get('*/map-pins', async ({ request }) => {
        const isEastTile = Number(new URL(request.url).searchParams.get('sw_lng')) >= eastEdge;
        if (isEastTile) {
          await eastTile;
        }

        return HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            items: isEastTile
              ? [{ type: 'COMMUNITY', id: 2, lat: 37.45, lng: eastEdge + 0.02 }]
              : [{ type: 'COMMUNITY', id: 1, lat: 37.4, lng: 127.1 }],
            limit: 500,
            limit_exceeded: false,
          },
        });
      }),
    );

    renderHomePage();
    expect(await screen.findByTestId('map-marker-COMMUNITY-1')).toBeInTheDocument();
    const firstShownIndex = mapHarness.markerCounts.findIndex((count) => count > 0);

    act(() => {
      mapHarness.onViewportChange?.(nextViewport);
    });

    expect(screen.getByTestId('map-marker-COMMUNITY-1')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('data-map-pins-range', 'previous');
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true');

    act(() => {
      mapHarness.onUserLocationChange?.({ lat: 37.3945, lng: 127.1112 });
    });
    expect(screen.getByTestId('map-marker-COMMUNITY-1')).toBeInTheDocument();

    act(() => {
      mapHarness.onViewportChange?.(nextViewport);
    });
    releaseEastTile();

    expect(await screen.findByTestId('map-marker-COMMUNITY-2')).toBeInTheDocument();
    expect(screen.getByTestId('map-marker-COMMUNITY-1')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('data-map-pins-range', 'current');
    expect(mapHarness.markerCounts.slice(firstShownIndex)).not.toContain(0);
  });

  it('이동이 끝나면 캐시된 핀을 바로 그리고, 조회는 디바운스가 끝난 뒤에 한다', async () => {
    const toViewport = (west: number): MapViewport => ({
      level: 9,
      northEast: { lat: 37.6, lng: west + 0.2 },
      northWest: { lat: 37.6, lng: west },
      southEast: { lat: 37.3, lng: west + 0.2 },
      southWest: { lat: 37.3, lng: west },
    });
    const requestedUrls: string[] = [];

    renderHomePage();
    expect(await screen.findByTestId('map-marker-COMPANION-10')).toBeInTheDocument();
    await screen.findByText('판교역 근처 카페 추천');
    const countMarkers = () => screen.queryAllByTestId(/^map-marker-/).length;
    const initialMarkerCount = countMarkers();
    act(() => mapHarness.onViewportChange?.(toViewport(129)));
    await waitFor(() => expect(countMarkers()).toBe(0));
    server.events.on('request:start', ({ request }) => {
      requestedUrls.push(request.url);
    });

    act(() => mapHarness.onViewportSettle?.(toViewport(127)));

    expect(countMarkers()).toBe(initialMarkerCount);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requestedUrls).toEqual([]);
    server.events.removeAllListeners();
  });

  it('처음 보는 타일로 이동하면 핀 응답을 받은 뒤 이동 지표를 한 번 기록한다', async () => {
    renderHomePage();
    expect(await screen.findByTestId('map-marker-COMPANION-10')).toBeInTheDocument();
    const nextViewport: MapViewport = {
      level: 9,
      northEast: { lat: 37.6, lng: 129.2 },
      northWest: { lat: 37.6, lng: 129 },
      southEast: { lat: 37.3, lng: 129.2 },
      southWest: { lat: 37.3, lng: 129 },
    };

    act(() => mapHarness.onViewportSettle?.(nextViewport));
    act(() => mapHarness.onViewportChange?.(nextViewport, 'drag'));

    await waitFor(() =>
      expect(analytics.sendAnalyticsEvent).toHaveBeenCalledExactlyOnceWith(
        'map_pin_move',
        expect.objectContaining({ source: 'drag', result: 'resolved' }),
      ),
    );
    expect(analytics.sendClarityEvent).toHaveBeenCalledExactlyOnceWith('map_pin_new_tile');
  });

  it('주변 게시글 API 응답을 바텀시트에 렌더링한다', async () => {
    renderHomePage();

    expect(await screen.findByRole('button', { name: /판교역 → 강남역/ })).toBeInTheDocument();
    expect(screen.getByText('판교역 근처 카페 추천')).toBeInTheDocument();
    expect(screen.getByText(/택시 · 320m/)).toBeInTheDocument();
    expect(screen.getAllByRole('list').at(-1)).toHaveClass(
      'pb-[calc(72px+env(safe-area-inset-bottom,0px))]',
    );

    expect(screen.getAllByTestId('bottom-sheet-content').at(-1)).toHaveClass(
      '[scrollbar-width:none]',
      '[-ms-overflow-style:none]',
      '[&::-webkit-scrollbar]:hidden',
    );
  });

  it('게시글 리스트 하단에 도달하면 다음 페이지 게시글을 조회한다', async () => {
    const requestedCursors: (string | null)[] = [];

    server.use(
      http.get('*/nearby-posts', ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        requestedCursors.push(cursor);

        return HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            items:
              cursor === null
                ? [
                    {
                      type: 'COMMUNITY',
                      id: 88,
                      title: '첫 페이지 게시글',
                      author: { nickname: '루디', profile_image_url: null },
                      distance_m: 540,
                      comment_count: 3,
                      created_at: '2026-09-03T10:00:00.000Z',
                    },
                  ]
                : [
                    {
                      type: 'COMMUNITY',
                      id: 89,
                      title: '다음 페이지 게시글',
                      author: { nickname: '하루', profile_image_url: null },
                      distance_m: 620,
                      comment_count: 1,
                      created_at: '2026-09-03T11:00:00.000Z',
                    },
                  ],
            next_cursor: cursor === null ? 'next-page' : null,
          },
        });
      }),
    );

    renderHomePage();

    expect(await screen.findByRole('button', { name: /첫 페이지 게시글/ })).toBeInTheDocument();
    expect(screen.getByTestId('home-post-list-load-more')).toBeInTheDocument();

    MockIntersectionObserver.trigger();

    expect(await screen.findByRole('button', { name: /다음 페이지 게시글/ })).toBeInTheDocument();
    expect(requestedCursors).toEqual([null, 'next-page']);
  });

  it('주변 게시글 조회 오류를 ResultSection으로 표시하고 다시 조회한다', async () => {
    const user = userEvent.setup();
    let requestCount = 0;

    server.use(
      http.get('*/nearby-posts', () => {
        requestCount += 1;

        if (requestCount === 1) {
          return HttpResponse.json(
            {
              message: '서버 오류가 발생했습니다',
              error: { code: 'INTERNAL_SERVER_ERROR', field: null },
            },
            { status: 500 },
          );
        }

        return HttpResponse.json({
          message: '조회에 성공했습니다',
          data: { items: [], next_cursor: null },
        });
      }),
    );

    renderHomePage();

    expect(
      await screen.findByRole('heading', { name: '게시글을 불러올 수 없어요' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/게시글을 불러오는 중 오류가 발생했어요/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '다시 불러오기' }));

    await waitFor(() => expect(requestCount).toBe(2));
    expect(
      await screen.findByRole('heading', { name: '등록된 게시글이 없어요' }),
    ).toBeInTheDocument();
  });

  it('주변 게시글이 없으면 게시글 등록 ResultSection을 표시한다', async () => {
    server.use(
      http.get('*/nearby-posts', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: { items: [], next_cursor: null },
        }),
      ),
    );

    renderHomePage();

    expect(
      await screen.findByRole('heading', { name: '등록된 게시글이 없어요' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '글 등록하기' })).toBeInTheDocument();
  });

  it('핀 수 제한을 넘으면 지도 확대 안내 Snackbar를 표시한다', async () => {
    server.use(
      http.get('*/map-pins', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: { items: [], limit: 500, limit_exceeded: true },
        }),
      ),
    );

    renderHomePage();

    expect(await screen.findByRole('status')).toHaveTextContent(
      '핀이 너무 많아요. 지도를 확대해 주세요.',
    );
  });

  it('핀을 조회하지 않는 레벨까지 줌아웃하면 확대 안내를 표시한다', async () => {
    renderHomePage();
    expect(await screen.findByTestId('map-marker-COMMUNITY-88')).toBeInTheDocument();

    act(() => {
      mapHarness.onViewportChange?.({
        level: 11,
        northEast: { lat: 38, lng: 127.6 },
        northWest: { lat: 38, lng: 126.6 },
        southEast: { lat: 37, lng: 127.6 },
        southWest: { lat: 37, lng: 126.6 },
      });
    });

    expect(await screen.findByRole('status')).toHaveTextContent(
      '지도를 확대하면 핀을 볼 수 있어요.',
    );
    expect(screen.getByTestId('map-marker-COMMUNITY-88')).toBeInTheDocument();
  });

  it('핀 목록 조회 오류를 재시도 가능한 Snackbar로 표시한다', async () => {
    const user = userEvent.setup();
    let requestCount = 0;

    server.use(
      http.get('*/map-pins', () => {
        requestCount += 1;

        if (requestCount === 1) {
          return HttpResponse.json(
            {
              message: '서버 오류가 발생했습니다',
              error: { code: 'INTERNAL_SERVER_ERROR', field: null },
            },
            { status: 500 },
          );
        }

        return HttpResponse.json({
          message: '조회에 성공했습니다',
          data: { items: [], limit: 500, limit_exceeded: false },
        });
      }),
    );

    renderHomePage();

    expect(await screen.findByRole('status')).toHaveTextContent(
      '핀 목록 조회 중 오류가 발생했어요',
    );

    await user.click(screen.getByRole('button', { name: '다시 시도' }));

    await waitFor(() => expect(requestCount).toBe(2));
    await waitFor(() =>
      expect(screen.queryByText('핀 목록 조회 중 오류가 발생했어요')).not.toBeInTheDocument(),
    );
  });

  it('API로 받은 게시글을 선택하면 상세 API 응답으로 바텀모달을 연다', async () => {
    const user = userEvent.setup();

    renderHomePage();
    await user.click(await screen.findByRole('button', { name: /판교역 → 강남역/ }));

    const modal = await screen.findByRole('dialog', { name: '바텀모달' });

    expect(modal).toBeInTheDocument();
    expect(modal).toHaveStyle({
      bottom: 'calc(72px + env(safe-area-inset-bottom, 0px) + 8px)',
    });
    expect(await screen.findByText('택시 같이 타실 분 구해요')).toBeInTheDocument();
    expect(screen.getByText('판교역')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '근처 핀 게시글' })).not.toBeInTheDocument();
  });

  it('동행모집 게시글이 주변 목록에 없어도 핀 상세와 참여자 정보를 표시한다', async () => {
    const user = userEvent.setup();

    server.use(
      http.get('*/nearby-posts', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            items: [
              {
                type: 'COMMUNITY',
                id: 88,
                title: '판교역 근처 카페 추천',
                author: { nickname: '루디', profile_image_url: null },
                distance_m: 540,
                comment_count: 3,
                created_at: '2026-09-03T10:00:00.000Z',
              },
            ],
            next_cursor: null,
          },
        }),
      ),
      http.get('*/companion-posts/10', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 10,
            title: '택시 같이 타실 분 구해요',
            content: '판교역에서 강남역까지 같이 이동해요.',
            transport_type: 'TAXI',
            origin_name: '판교역',
            dest_name: '강남역',
            departure_at: '2026-09-05T08:30:00.000Z',
            is_expired: false,
            current_count: 1,
            capacity: 3,
            is_full: false,
            author: { nickname: '우림' },
            participants: null,
            chat_room_id: null,
            joined: false,
          },
        }),
      ),
    );

    renderHomePage();
    await user.click(await screen.findByTestId('map-marker-COMPANION-10'));

    expect(await screen.findByText('택시 같이 타실 분 구해요')).toBeInTheDocument();
    expect(screen.getByText('참여자')).toBeInTheDocument();
  });

  it('커뮤니티 게시글 상세에서 하단에 도달하면 다음 댓글 페이지를 조회한다', async () => {
    const user = userEvent.setup();

    const { queryClient } = renderHomePage();
    await user.click(await screen.findByRole('button', { name: /판교역 근처 카페 추천/ }));

    expect(await screen.findByText('저도 궁금해요!')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '우림 프로필' })).toHaveAttribute(
      'src',
      'https://moyeota-prod-images.s3.ap-northeast-2.amazonaws.com/profile/e40f6edd-55d2-4440-ab80-0921501cc4f7.jpg',
    );

    const commentList = screen.getByText('저도 궁금해요!').closest('ul');
    expect(commentList?.firstElementChild).toHaveTextContent('조용한 분위기의 카페를 찾고 있어요.');
    expect(commentList?.lastElementChild).toHaveTextContent('저도 궁금해요!');
    expect(MockIntersectionObserver.callbacks).not.toHaveLength(0);

    MockIntersectionObserver.trigger();

    await waitFor(() =>
      expect(
        queryClient.getQueryData<{ pages: unknown[] }>(['community-posts', 'comments', 88])?.pages,
      ).toHaveLength(2),
    );
  });

  it('댓글 작성자 정보가 없어도 게시글 상세를 표시한다', async () => {
    const user = userEvent.setup();

    server.use(
      http.get('*/community-posts/88/comments', () =>
        HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            items: [
              {
                id: 99,
                content: '작성자 정보가 없는 댓글입니다.',
                created_at: '2026-09-03T11:00:00.000Z',
              },
            ],
            next_cursor: null,
          },
        }),
      ),
    );

    renderHomePage();
    await user.click(await screen.findByRole('button', { name: /판교역 근처 카페 추천/ }));

    expect(await screen.findByText('작성자 정보가 없는 댓글입니다.')).toBeInTheDocument();
  });

  it('커뮤니티 댓글 작성 API를 호출하고 성공 Snackbar를 표시한다', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAccessToken('mock-access-token');

    renderHomePage();
    await user.click(await screen.findByRole('button', { name: /판교역 근처 카페 추천/ }));

    const input = await screen.findByRole('textbox', { name: '댓글 입력' });
    await user.type(input, '새로 남긴 댓글입니다');
    await user.click(screen.getByRole('button', { name: '댓글 전송' }));

    const snackbar = await screen.findByRole('status');

    expect(snackbar).toHaveTextContent('댓글이 등록되었어요');
    expect(snackbar).toHaveClass('mx-6', 'mb-2', '!w-auto', '!max-w-none');
  });

  it.each([
    {
      name: '없는 동행 글(404)',
      type: 'COMPANION',
      id: 10,
      path: '*/companion-posts/10',
      status: 404,
    },
    {
      name: '취소된 동행 글(410)',
      type: 'COMPANION',
      id: 10,
      path: '*/companion-posts/10',
      status: 410,
    },
    {
      name: '삭제된 커뮤니티 글(404)',
      type: 'COMMUNITY',
      id: 88,
      path: '*/community-posts/88',
      status: 404,
    },
  ])(
    '$name 핀을 누르면 안내 Dialog를 띄우고 핀을 지도에서 지운다',
    async ({ id, path, status, type }) => {
      const user = userEvent.setup();
      const markerId = `map-marker-${type}-${id}`;
      const items = [
        { type: 'COMPANION', id: 10, lat: 37.3948, lng: 127.1111 },
        { type: 'COMMUNITY', id: 88, lat: 37.4, lng: 127.1 },
      ];
      let isDeleted = false;

      server.use(
        http.get('*/map-pins', () =>
          HttpResponse.json({
            message: '조회에 성공했습니다',
            data: {
              items: isDeleted ? items.filter((item) => item.id !== id) : items,
              limit: 500,
              limit_exceeded: false,
            },
          }),
        ),
        http.get(path, () =>
          HttpResponse.json(
            { message: '없는 게시글', error: { code: 'POST_NOT_FOUND', field: null } },
            { status },
          ),
        ),
      );

      renderHomePage();
      const marker = await screen.findByTestId(markerId);
      isDeleted = true;
      await user.click(marker);

      const dialog = await screen.findByRole('dialog', { name: '존재하지 않는 게시글입니다' });
      expect(screen.queryByRole('dialog', { name: '바텀모달' })).not.toBeInTheDocument();
      await waitFor(() => expect(screen.queryByTestId(markerId)).not.toBeInTheDocument());
      expect(
        screen.getByTestId(
          type === 'COMPANION' ? 'map-marker-COMMUNITY-88' : 'map-marker-COMPANION-10',
        ),
      ).toBeInTheDocument();

      await user.click(within(dialog).getByRole('button', { name: '확인' }));

      await waitFor(() =>
        expect(
          screen.queryByRole('dialog', { name: '존재하지 않는 게시글입니다' }),
        ).not.toBeInTheDocument(),
      );
    },
  );

  it('게시글 조회가 서버 오류면 안내 Dialog를 띄우지 않고 핀을 다시 조회하지 않는다', async () => {
    const user = userEvent.setup();
    let mapPinsRequestCount = 0;

    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname.endsWith('/map-pins')) {
        mapPinsRequestCount += 1;
      }
    });
    server.use(
      http.get('*/companion-posts/10', () =>
        HttpResponse.json(
          { message: '서버 오류', error: { code: 'INTERNAL_SERVER_ERROR', field: null } },
          { status: 500 },
        ),
      ),
    );

    renderHomePage();
    await user.click(await screen.findByTestId('map-marker-COMPANION-10'));

    expect(
      await screen.findByRole('heading', { name: '게시글을 불러올 수 없어요' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('dialog', { name: '존재하지 않는 게시글입니다' }),
    ).not.toBeInTheDocument();
    expect(mapPinsRequestCount).toBe(1);
    server.events.removeAllListeners();
  });

  it('게시글 상세 조회 오류를 ResultSection으로 표시하고 다시 조회한다', async () => {
    const user = userEvent.setup();
    let requestCount = 0;

    server.use(
      http.get('*/companion-posts/10', () => {
        requestCount += 1;

        if (requestCount === 1) {
          return HttpResponse.json(
            {
              message: '서버 오류가 발생했습니다',
              error: { code: 'INTERNAL_SERVER_ERROR', field: null },
            },
            { status: 500 },
          );
        }

        return HttpResponse.json({
          message: '조회에 성공했습니다',
          data: {
            id: 10,
            title: '택시 같이 타실 분 구해요!',
            content: '판교역에서 강남역까지 같이 이동해요.',
            author: { nickname: '우림', profile_image_url: null },
            transport_type: 'TAXI',
            departure_at: '2026-08-24T09:40:00.000Z',
            origin_name: '판교역',
            dest_name: '강남역',
            current_count: 2,
            capacity: 4,
            is_expired: false,
            participants: null,
          },
        });
      }),
    );

    renderHomePage();
    await user.click(await screen.findByRole('button', { name: /판교역 → 강남역/ }));

    expect(
      await screen.findByRole('heading', { name: '게시글을 불러올 수 없어요' }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '다시 불러오기' }));

    await waitFor(() => expect(requestCount).toBe(2));
    expect(await screen.findByText('택시 같이 타실 분 구해요!')).toBeInTheDocument();
  });

  it('동행모집 상세에서 채팅 참여에 성공하면 응답의 채팅방으로 이동한다', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAccessToken('mock-access-token');

    renderHomePage();
    await user.click(await screen.findByRole('button', { name: /판교역 → 강남역/ }));
    await user.click(await screen.findByRole('button', { name: '채팅 참여하기' }));

    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/chatroom/501'));
  });

  it('비로그인 사용자가 동행 참여를 누르면 로그인 유도 Dialog를 표시하고 API를 호출하지 않는다', async () => {
    const user = userEvent.setup();
    let joinRequestCount = 0;

    server.use(
      http.post('*/companion-posts/10/participants', () => {
        joinRequestCount += 1;
        return HttpResponse.json({ data: { chat_room_id: 501 } }, { status: 201 });
      }),
    );

    renderHomePage();
    await user.click(await screen.findByRole('button', { name: /판교역 → 강남역/ }));
    await user.click(await screen.findByRole('button', { name: '채팅 참여하기' }));

    expect(screen.getByRole('dialog', { name: '로그인이 필요해요' })).toBeInTheDocument();
    expect(joinRequestCount).toBe(0);
  });

  it('채팅 참여 API 오류를 버튼 위 Snackbar로 표시한다', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAccessToken('mock-access-token');
    server.use(
      http.post('*/companion-posts/10/participants', () =>
        HttpResponse.json(
          {
            message: '이미 참여 중인 게시글입니다',
            error: { code: 'ALREADY_JOINED', field: null },
          },
          { status: 409 },
        ),
      ),
    );

    renderHomePage();
    await user.click(await screen.findByRole('button', { name: /판교역 → 강남역/ }));
    const joinButton = await screen.findByRole('button', { name: '채팅 참여하기' });

    await user.click(joinButton);

    const snackbar = await screen.findByRole('status');

    expect(snackbar).toHaveTextContent('이미 참여 중인 게시글입니다');
    expect(snackbar.parentElement?.nextElementSibling).toBe(joinButton);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('가입 완료 Snackbar를 홈 하단에 표시한다', () => {
    renderHomePage();

    act(() => useSnackbarStore.getState().showSnackbar('가입이 완료되었어요', 'positive'));

    const snackbarViewport = screen.getByText('가입이 완료되었어요').closest('[role="region"]');

    expect(snackbarViewport).toBeInTheDocument();
    expect(snackbarViewport).toHaveClass('z-[2147483647]');
  });
});
