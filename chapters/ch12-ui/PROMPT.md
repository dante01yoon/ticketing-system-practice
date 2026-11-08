# 12장 화면 만들기와 실제 동작 확인 — 사용한 프롬프트

강의 영상에서 실제로 입력한 프롬프트 원문이에요. 영상에서 프롬프트가 길면 여기서 그대로 복사해 쓰세요.
팀(lead · test · server · review)은 OpenRig로 띄우고, 프롬프트는 Herdr의 해당 칸에 입력했어요.

## 1. lead 칸 (화면 만들기)

```text
12장은 화면이야. ① frontend/에 Vite + React + TypeScript로 만들고, 폴더 주인은 server로 규칙 문서에 한 줄 추가해. ② API 타입은 손으로 쓰지 마. npm run gen:api가 docs/openapi.yaml을 openapi-typescript로 읽어 frontend/src/api/schema.d.ts를 만들고, 호출은 openapi-fetch로 그 타입을 그대로 써. 생성 파일이 계약과 다르면 실패하는 npm run check:api도 만들어. ③ 흐름은 공연 목록 → 대기열 순번 → 좌석맵 → 홀드(서버가 준 만료 시각으로 남은 시간 표시) → 모의 결제 → 예매 확정이야. 사용자는 주소의 ?user=u1로 정해서 X-User-Id에 넣어. ④ 동시성: 좌석을 연타해도 요청은 한 번만 보내고, 409면 「방금 다른 분이 선택했어요」를 띄우고 좌석맵을 다시 받아. 좌석맵은 몇 초마다 새로 받아서 남이 잡은 좌석이 바로 바뀌게 하고, 결제를 다시 보내도 같은 Idempotency-Key를 써. ⑤ 디자인은 실제 예매 사이트처럼 무대·구역·열 번호가 있는 좌석맵으로 하고, 상태는 색과 글자를 같이 써. 그라데이션·이모지·장식용 카드·지어낸 홍보 문구는 빼. ⑥ test에게 tests/e2e에 Playwright 테스트를 먼저 쓰게 해서 RED를 확인하고 해시를 기록해. 예매 한 바퀴와, 브라우저 두 개가 같은 좌석을 동시에 누르면 하나만 홀드되고 다른 쪽엔 안내가 뜨는 테스트야. ⑦ server가 구현해서 GREEN을 만든 다음, review에게 타입 생성·동시성 처리·화면 완성도 검토를 맡겨. 서버는 docker compose(nginx 뒤 세 대)를 쓰고 Vite 프록시로 붙여.
```

## 2. lead 칸 (화면 고치기)

화면을 직접 열어 본 뒤 보낸 부탁이에요.

```text
화면을 직접 열어 보니 고칠 점이 있어. ① 좌석맵과 내 선택 정보가 한 화면에 들어오게 해 줘. 넓으면 왼쪽은 좌석맵, 오른쪽은 내 선택 패널(좌석·남은 시간·결제 버튼·안내)로 나누고, 폭 900px보다 좁으면 위아래로 쌓아. ② 구역은 API에 없으니 지어내지 말고 빼. 열 글자와 좌석 번호, 가운데 통로만 남겨. ③ 빈 좌석은 번호만 보여 주고, 선택 중·판매됨·내 좌석은 색과 짧은 글자로 구분해. 범례는 맵 위에 한 줄로. ④ 409 안내는 좌석맵 바로 위에 눈에 띄게 몇 초 동안 띄워. ⑤ 시간은 한국 시간으로 「6월 1일(토) 오후 7:00」처럼 보여 줘. ⑥ 글자는 16px 기준, 색은 중립색에 강조색 하나만 써. ⑦ test가 바뀐 화면에 맞게 e2e를 먼저 고치고, server가 구현하고, review가 다시 확인해. 끝나면 e2e·check:api·build가 모두 통과하는지 알려 줘.
```

## 3. lead 칸 (시연 도구)

```text
마지막으로 화면을 켜 둔 채 부하를 걸어 보려고 해. ① loadtest/buyers.py에 사용자 300명이 대기열 입장권을 받고, 남은 좌석 중 하나를 무작위로 골라 홀드하고, 성공하면 모의 결제까지 하는 Locust 시나리오를 만들어. 409는 실패가 아니라 정상 응답으로 세어. ② scripts/check_double_booking.py는 DB에서 좌석 하나에 확정 예매가 두 건 이상인 경우를 세서, 0건이면 OK를 출력해. ③ scripts/reset_demo.py는 시연 전에 예매와 홀드를 지우고 좌석을 모두 빈 좌석으로 되돌려. ④ test가 두 스크립트의 테스트를 먼저 쓰고, server가 구현하고, review가 확인해 줘.
```

## 사람이 셸에서 친 명령

```bash
docker compose up -d
grep -E '"(gen|check):api"' frontend/package.json
grep -n -A6 'Concert: {' frontend/src/api/schema.d.ts
cat frontend/src/api/client.ts
cd frontend && npm run check:api
sed -i '' '497,501s/starts_at/start_time/' ../docs/openapi.yaml && git diff ../docs/openapi.yaml | grep '^[-+] '
npm run check:api 2>&1 | tail -2
npm run gen:api
npm run build 2>&1 | grep error
git checkout ../docs/openapi.yaml src/api/schema.d.ts && npm run build 2>&1 | tail -1
cd ../tests/e2e && npx playwright test --reporter=line 2>&1 | tail -8
cd ../.. && python3 scripts/verify_tests.py check
git log --oneline | head -4
```

## 시연(브라우저 네 개 + 부하)

```bash
uv run python scripts/reset_demo.py
cd frontend && npm run dev
# 브라우저 네 개: http://localhost:5173/?user=u1 ~ u4
uvx locust -f loadtest/buyers.py --headless -u 300 -r 15 -t 45s --host http://localhost:8080
uv run python scripts/check_double_booking.py
```

## 연습 문제 풀이

문제: 좌석을 잡으면 남은 시간이 4분 58초처럼 흘러가요. 내 컴퓨터 시계가 2분 빠르다면 남은 시간은 어떻게 보일까요? 화면이 내 시계만 믿었다면 어떻게 됐을까요?

답: 그래도 4분 58초처럼 맞게 보여요. 코드는 `frontend/src/components/SeatMapView.tsx`에 있어요.

```ts
offset: Date.parse(data.held_at) - receivedAt          // 서버 시각 - 응답을 받은 내 시각
const remainingMs = hold.expiresAt - (Date.now() + hold.offset);  // 내 시계를 서버 기준으로 고쳐서 계산
```

내 시계가 2분 빠르면 `offset`이 약 -2분이 돼요. `Date.now() + offset`이 서버 시각과 거의 같아져서, 시계가 틀려도 남은 시간은 그대로예요.

내 시계만 믿고 `expiresAt - Date.now()`로 계산했다면 2분 적은 2분 58초로 보여요. 반대로 시계가 2분 느리면 6분 58초로 보여서, 서버에서는 이미 풀린 좌석을 아직 내 좌석으로 믿게 돼요.
