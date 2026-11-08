import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// StrictMode를 쓰지 않는다: 개발 모드의 이중 effect가 대기열·홀드 요청을 두 번 보내 보이게 하기 때문.
createRoot(document.getElementById("root")!).render(<App />);
