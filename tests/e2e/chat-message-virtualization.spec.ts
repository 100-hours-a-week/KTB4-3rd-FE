import { expect, test, type Page, type Route, type WebSocketRoute } from '@playwright/test';

const APP_RENDER_TIMEOUT = 15_000;
const PAGE_SIZE = 50;

type MessageOverrides = Record<number, Record<string, unknown>>;

type ChatOptions = {
  latestId: number;
  firstPageStartId: number;
  lastReadMessageId?: number | null;
  overrides?: MessageOverrides;
  taxiPot?: boolean;
};

async function fulfillJson(route: Route, data: unknown) {
  await route.fulfill({
    contentType: 'application/json',
    status: 200,
    body: JSON.stringify({ message: '조회에 성공했습니다', data }),
  });
}

function createMessage(id: number, overrides: MessageOverrides = {}) {
  return {
    id,
    type: 'TEXT',
    content: id % 4 === 0 ? `메시지 ${id} ${'여러 줄로 길어지는 내용 '.repeat(6)}` : `메시지 ${id}`,
    sender: { id: id % 3 === 0 ? 7 : 9, nickname: id % 3 === 0 ? '제리' : '루디' },
    created_at: '2026-09-05T07:41:12.000Z',
    ...overrides[id],
  };
}

async function setupChat(
  page: Page,
  { latestId, firstPageStartId, lastReadMessageId = null, overrides, taxiPot }: ChatOptions,
) {
  const previousRequests: string[] = [];
  let socket: WebSocketRoute | undefined;
  const range = (start: number, end: number) => ({
    items: Array.from({ length: end - start + 1 }, (_, index) =>
      createMessage(start + index, overrides),
    ),
    before_cursor: start > 1 ? String(start) : null,
    after_cursor: null,
  });

  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript(() => {
    window.localStorage.setItem(
      'moyeota-auth',
      JSON.stringify({ state: { accessToken: 'mock-access-token' }, version: 0 }),
    );
  });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());

    if (url.pathname.endsWith('/auth/tokens')) {
      return fulfillJson(route, { access_token: 'mock-access-token' });
    }

    if (url.pathname.endsWith('/users/me')) {
      return fulfillJson(route, {
        id: 7,
        nickname: '제리',
        profile_image_url: null,
        has_bank_account: false,
      });
    }

    if (url.pathname.endsWith('/chat-rooms/501/messages')) {
      const before = url.searchParams.get('before');

      if (before) {
        previousRequests.push(before);
        const end = Number(before) - 1;
        return fulfillJson(route, range(Math.max(1, end - PAGE_SIZE + 1), end));
      }

      return fulfillJson(route, range(firstPageStartId, latestId));
    }

    if (url.pathname.endsWith('/chat-rooms/501')) {
      return fulfillJson(route, {
        id: 501,
        companion_id: 30,
        kind: taxiPot ? 'TAXI_POT' : 'GENERAL',
        title: '8시 판교역',
        host_id: 7,
        origin_name: '판교역',
        dest_name: '강남역',
        departure_at: '2026-09-05T08:30:00.000Z',
        current_count: 3,
        capacity: 4,
        companion_status: 'IN_PROGRESS',
        closed_at: null,
        last_read_message_id: lastReadMessageId,
        participants: [],
      });
    }

    if (url.pathname.endsWith('/taxi-pots/30')) {
      return fulfillJson(route, {
        id: 30,
        chat_room_id: 501,
        status: 'IN_PROGRESS',
        origin_name: '판교역',
        dest_name: '강남역',
        departure_at: '2026-09-05T08:30:00.000Z',
        current_count: 3,
        capacity: 4,
        host_id: 7,
      });
    }

    return fulfillJson(route, {});
  });
  await page.routeWebSocket(
    (url) => url.pathname.endsWith('/api/wss'),
    (webSocket) => {
      socket = webSocket;
      webSocket.onMessage((frame) => {
        if (/^(CONNECT|STOMP)/.test(String(frame))) {
          webSocket.send('CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0');
        }
      });
    },
  );
  await page.goto('/chatroom/501');

  const list = page.getByLabel('채팅 메시지');
  await expect(list.locator('[data-message-id]').first()).toBeVisible({
    timeout: APP_RENDER_TIMEOUT,
  });

  return {
    list,
    previousRequests,
    sendLiveMessage: (id: number) =>
      socket?.send(
        [
          'MESSAGE',
          'destination:/sub/chat/501',
          'subscription:chat-subscription',
          `message-id:${id}`,
          'content-type:application/json',
          '',
          `${JSON.stringify(createMessage(id))}\0`,
        ].join('\n'),
      ),
  };
}

function distanceFromBottom(page: Page) {
  return page
    .getByLabel('채팅 메시지')
    .evaluate((element) =>
      Math.round(element.scrollHeight - element.clientHeight - element.scrollTop),
    );
}

test('메시지가 많아도 화면 주변만 렌더링하고 최신 메시지에서 시작한다', async ({ page }) => {
  const { list } = await setupChat(page, { firstPageStartId: 1, latestId: 500 });

  await expect(list.locator('[data-message-id="500"]')).toBeInViewport();
  await expect.poll(() => distanceFromBottom(page)).toBeLessThanOrEqual(1);
  expect(await list.locator('[data-message-id]').count()).toBeLessThan(60);
});

test('안 읽은 첫 메시지를 화면 가운데에 표시한다', async ({ page }) => {
  const { list } = await setupChat(page, {
    firstPageStartId: 1,
    lastReadMessageId: 249,
    latestId: 500,
  });

  await expect(list.locator('[data-message-id="250"]')).toBeInViewport();
  await expect
    .poll(async () => {
      const [target, viewport] = await Promise.all([
        list.locator('[data-message-id="250"]').boundingBox(),
        list.boundingBox(),
      ]);

      return target && viewport
        ? Math.abs(target.y + target.height / 2 - (viewport.y + viewport.height / 2))
        : Number.POSITIVE_INFINITY;
    })
    .toBeLessThan(40);
});

for (const taxiPot of [false, true]) {
  test(`${taxiPot ? '택시팟' : '일반'} 채팅에서 이전 메시지를 불러와도 보던 위치를 유지한다`, async ({
    page,
  }) => {
    const { list, previousRequests } = await setupChat(page, {
      firstPageStartId: 251,
      latestId: 300,
      taxiPot,
    });

    await expect.poll(() => distanceFromBottom(page)).toBeLessThanOrEqual(1);
    await list.evaluate((element) => {
      element.scrollTop = 0;
    });

    await expect.poll(() => previousRequests.length).toBe(1);
    await expect(list.locator('[data-message-id="251"]')).toBeInViewport();
    // 위치가 유지되면 상단 sentinel이 화면을 벗어나 연쇄 조회가 일어나지 않는다.
    await page.waitForTimeout(700);
    expect(previousRequests).toEqual(['251']);
    await expect(list.locator('[data-message-id="251"]')).toBeInViewport();
  });
}

test('새 메시지를 받으면 최신 메시지로 이동한다', async ({ page }) => {
  const { list, sendLiveMessage } = await setupChat(page, { firstPageStartId: 1, latestId: 300 });

  await expect.poll(() => distanceFromBottom(page)).toBeLessThanOrEqual(1);
  sendLiveMessage(301);

  await expect(list.locator('[data-message-id="301"]')).toBeInViewport();
  await expect.poll(() => distanceFromBottom(page)).toBeLessThanOrEqual(1);
});

test('위로 스크롤하는 동안 메시지가 순서대로 겹치지 않고 표시된다', async ({ page }) => {
  const { list } = await setupChat(page, { firstPageStartId: 1, latestId: 300 });

  await page.mouse.move(196, 400);

  for (let step = 0; step < 15; step += 1) {
    await page.mouse.wheel(0, -700);
    await page.waitForTimeout(50);

    const rows = await list.locator('[data-index]').evaluateAll((elements) =>
      elements.map((element) => {
        const { bottom, top } = element.getBoundingClientRect();
        return { bottom, index: Number(element.getAttribute('data-index')), top };
      }),
    );

    expect(rows.length).toBeGreaterThan(0);
    for (const [position, row] of rows.entries()) {
      const previous = rows[position - 1];

      if (previous) {
        expect(row.index).toBe(previous.index + 1);
        expect(Math.abs(row.top - previous.bottom)).toBeLessThanOrEqual(1);
      }
    }
  }
});

test('화면 밖으로 나간 미터기 사진 요청도 선택한 사진 확인 화면을 유지한다', async ({ page }) => {
  const { list } = await setupChat(page, {
    firstPageStartId: 1,
    latestId: 300,
    overrides: { 10: { type: 'SYSTEM_METER_REQUESTED', content: null, sender: undefined } },
    taxiPot: true,
  });

  await expect.poll(() => distanceFromBottom(page)).toBeLessThanOrEqual(1);
  await list
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: 'meter.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      ),
    });

  const confirmation = page.getByLabel('미터기 사진 확인 화면');
  await expect(confirmation).toBeInViewport({ ratio: 1 });
});
