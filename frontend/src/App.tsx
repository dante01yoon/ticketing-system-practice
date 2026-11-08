import { useEffect, useState } from "react";
import { api, type Concert } from "./api/client";
import { formatKst } from "./format";
import { ConcertPage } from "./components/ConcertPage";

export function App() {
  const user = (new URLSearchParams(window.location.search).get("user") ?? "").trim();
  const [concert, setConcert] = useState<Concert | null>(null);

  if (!user) {
    return (
      <main>
        <h1>티켓 예매</h1>
        <p role="alert">주소에 ?user=아이디 를 붙여 주세요</p>
      </main>
    );
  }
  if (concert) {
    return (
      <main>
        <ConcertPage user={user} concert={concert} onBack={() => setConcert(null)} />
      </main>
    );
  }
  return (
    <main>
      <h1>공연 목록</h1>
      <ConcertList onSelect={setConcert} />
    </main>
  );
}

function ConcertList({ onSelect }: { onSelect: (c: Concert) => void }) {
  const [items, setItems] = useState<Concert[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .GET("/concerts")
      .then(({ data }) => {
        if (!alive) return;
        if (data) setItems(data.items);
        else setFailed(true);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  if (failed) return <p role="alert">공연 목록을 불러오지 못했어요</p>;
  if (!items) return <p>불러오는 중</p>;
  if (items.length === 0) return <p>예정된 공연이 없습니다</p>;
  return (
    <ul className="concerts">
      {items.map((c) => (
        <li key={c.id}>
          <button type="button" onClick={() => onSelect(c)}>
            <span className="concert-title">{c.title}</span>
            <span className="concert-date" data-testid="concert-datetime">
              {formatKst(c.starts_at)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
