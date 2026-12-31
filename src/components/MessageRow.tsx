import type { CSSProperties } from "react";
import { colorFor, initialOf } from "../lib/identity";
import { formatTime } from "../lib/time";
import type { ChatMessage } from "../lib/useChat";

interface MessageRowProps {
  message: ChatMessage;
  mine: boolean;
  compact: boolean;
  confirming: boolean;
  onReport: (id: string) => void;
}

export function MessageRow({
  message,
  mine,
  compact,
  confirming,
  onReport,
}: MessageRowProps) {
  const style = { "--mc": colorFor(message.cid) } as CSSProperties;

  return (
    <div
      className={`msg ${mine ? "is-mine" : ""} ${compact ? "is-compact" : ""}`}
      style={style}
    >
      {!mine && (
        <span
          className={`msg-avatar ${compact ? "is-ghost" : ""}`}
          aria-hidden="true"
        >
          {compact ? "" : initialOf(message.nickname)}
        </span>
      )}
      <div className="msg-body">
        {!mine && !compact && (
          <div className="msg-name">{message.nickname}</div>
        )}
        <div className="msg-bubble">
          <p className="msg-text">{message.text}</p>
          <div className="msg-meta">
            <time dateTime={new Date(message.createdAt).toISOString()}>
              {formatTime(message.createdAt)}
            </time>
            {!mine && (
              <button
                type="button"
                className={`msg-report ${confirming ? "is-confirming" : ""}`}
                onClick={() => onReport(message.id)}
                aria-label={
                  confirming ? "تأیید گزارش این پیام" : "گزارش این پیام"
                }
                title="گزارش این پیام"
              >
                {confirming ? "مطمئنی؟" : "⚑"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
