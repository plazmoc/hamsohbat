import { useCallback, useEffect, useState } from "react";
import { ChatRoom } from "./components/ChatRoom";
import { Lobby } from "./components/Lobby";
import { MAX_NICK, getCid, loadNickname, saveNickname } from "./lib/identity";

function parseRoomId(hash: string): string | null {
  const match = hash.match(/^#\/r\/([a-z0-9-]{2,40})$/i);
  return match ? match[1].toLowerCase() : null;
}

export default function App() {
  const [hash, setHash] = useState(() => window.location.hash);
  const [nickname, setNickname] = useState(() => loadNickname());
  const [cid] = useState(() => getCid());

  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const handleNicknameChange = useCallback((value: string) => {
    const clean = value.replace(/\s+/g, " ").slice(0, MAX_NICK);
    setNickname(clean);
    saveNickname(clean);
  }, []);

  const roomId = parseRoomId(hash);
  if (roomId) {
    return (
      <ChatRoom
        key={roomId}
        roomId={roomId}
        nickname={nickname}
        cid={cid}
        onNicknameChange={handleNicknameChange}
      />
    );
  }

  return (
    <Lobby nickname={nickname} onNicknameChange={handleNicknameChange} />
  );
}
