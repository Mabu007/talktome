import * as React from "react";
import { useRef, useState } from "react";
import "./sir-vibes.css";

export type SirVibesMood = "idle" | "listening" | "thinking" | "speaking" | "happy" | "confused";
export interface SirVibesPosition { x: number; y: number; }

interface SirVibesProps {
  mood: SirVibesMood;
  line: string;
  voiceActive: boolean;
  voiceLevel: number;
  gaze: { x: number; y: number };
  position: SirVibesPosition;
  onMove: (position: SirVibesPosition) => void;
  onTalkToggle: () => void;
}

type FlameDirection = "still" | "left" | "right";

export function SirVibes({
  mood, line, voiceActive, voiceLevel, gaze, position, onMove, onTalkToggle
}: SirVibesProps) {
  const [dragging, setDragging] = useState(false);
  const [direction, setDirection] = useState<FlameDirection>("still");
  const dragStart = useRef<{
    pointerId: number; x: number; y: number; lastX: number; position: SirVibesPosition;
  } | null>(null);

  const beginDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    dragStart.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      position
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const moveDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = dragStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - start.lastX;
    if (Math.abs(deltaX) > .35) setDirection(deltaX < 0 ? "left" : "right");
    start.lastX = event.clientX;
    onMove({
      x: start.position.x + event.clientX - start.x,
      y: start.position.y + event.clientY - start.y
    });
  };

  const endDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (dragStart.current?.pointerId !== event.pointerId) return;
    dragStart.current = null;
    setDragging(false);
    setDirection("still");
  };

  const gazeX = mood === "thinking" ? -.72 : mood === "confused" ? .58 : gaze.x;
  const gazeY = mood === "thinking" ? -.62 : mood === "confused" ? .18 : gaze.y;
  const mouthOpen = mood === "speaking";
  const mouthHeight = Math.max(7, Math.min(19, 7 + voiceLevel * 12));
  const classes = [
    "sirvibes-floating",
    "mood-" + mood,
    dragging ? "is-dragging" : "",
    direction !== "still" ? "travel-" + direction : ""
  ].filter(Boolean).join(" ");

  return (
    <div className={classes} style={{ left: position.x + "px", top: position.y + "px" }}
      aria-label="Sir Vibes, the eSirVibe flame companion">
      <div className="sirvibes-bubble" role="status" aria-live="polite">
        <span className="sirvibes-bubble-label">SIR VIBES</span>
        <span className="sirvibes-bubble-line">{line}</span>
      </div>

      <button className="sirvibes-flame-drag" type="button"
        aria-label="Drag Sir Vibes around the canvas" title="Drag Sir Vibes"
        onPointerDown={beginDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <svg className="sirvibes-flame-svg" viewBox="0 0 240 280" role="img"
          aria-label={mood === "speaking" ? "Sir Vibes is speaking" : mood === "listening" ? "Sir Vibes is listening" : "Sir Vibes flame face"}>
          <defs>
            <linearGradient id="sir-flame-fill" x1=".14" y1="0" x2=".8" y2="1">
              <stop offset="0" stopColor="#ff5a00"/>
              <stop offset=".48" stopColor="#ff3d00"/>
              <stop offset="1" stopColor="#f62908"/>
            </linearGradient>
            <linearGradient id="sir-flame-light" x1="0" y1="0" x2=".8" y2="1">
              <stop offset="0" stopColor="#ff7a16" stopOpacity=".42"/>
              <stop offset="1" stopColor="#ff3b00" stopOpacity="0"/>
            </linearGradient>
          </defs>

          <g className="sirvibes-flame-shape">
            <path className="sirvibes-flame-left"
              d="M47 171 C29 157 20 137 28 107 C34 128 48 141 66 149 C57 156 51 164 47 171 Z"
              fill="url(#sir-flame-fill)"/>
            <path className="sirvibes-flame-center"
              d="M78 153 C49 119 54 78 88 43 C107 24 128 11 153 3 C127 39 112 69 115 99 C117 119 130 137 149 153 C125 143 100 144 78 153 Z"
              fill="url(#sir-flame-fill)"/>
            <path className="sirvibes-flame-right"
              d="M119 153 C108 121 128 91 160 68 C178 55 198 45 220 39 C195 68 193 90 207 115 C218 134 230 151 230 172 C204 150 162 145 119 153 Z"
              fill="url(#sir-flame-fill)"/>
            <path className="sirvibes-flame-head"
              d="M28 147 C49 119 81 109 114 120 C145 107 181 120 204 146 C230 176 230 214 208 242 C185 269 149 280 110 273 C68 267 35 244 21 211 C11 187 14 165 28 147 Z"
              fill="url(#sir-flame-fill)"/>
            <path className="sirvibes-flame-highlight"
              d="M52 154 C70 131 94 126 116 132 C142 123 172 132 190 151"
              fill="none" stroke="url(#sir-flame-light)" strokeWidth="10" strokeLinecap="round"/>
          </g>

          <g className="sirvibes-face">
            <g className="sirvibes-eye sirvibes-eye-left">
              <ellipse cx="91" cy="174" rx="31" ry="39" fill="#fff2de"/>
              <ellipse cx={110 + gazeX * 8} cy={174 + gazeY * 6} rx="13" ry="22" fill="#050505"/>
            </g>
            <g className="sirvibes-eye sirvibes-eye-right">
              <ellipse cx="160" cy="157" rx="29" ry="37" fill="#fff2de"/>
              <ellipse cx={176 + gazeX * 7} cy={157 + gazeY * 6} rx="12" ry="20" fill="#050505"/>
            </g>
            <g className="sirvibes-mouth">
              <ellipse className="sirvibes-mouth-open" cx="130" cy="227" rx="21" ry={mouthHeight}
                fill="#050505" opacity={mouthOpen ? 1 : 0}/>
              <ellipse className="sirvibes-mouth-rest" cx="130" cy="227"
                rx={mood === "confused" ? 18 : 24} ry={mood === "confused" ? 6 : 8}
                fill="#050505" transform="rotate(-9 130 227)"
                opacity={mouthOpen || mood === "happy" ? 0 : 1}/>
              <path className="sirvibes-mouth-smile" d="M106 222 Q130 245 154 220"
                fill="none" stroke="#050505" strokeWidth="9" strokeLinecap="round"
                opacity={mood === "happy" ? 1 : 0}/>
            </g>
          </g>
        </svg>
      </button>

      <button className={"sirvibes-talk " + (voiceActive ? "is-listening" : "")}
        type="button" onClick={onTalkToggle} aria-pressed={voiceActive}
        aria-label={voiceActive ? "Stop talking to Sir Vibes" : "Talk to Sir Vibes"}
        title={voiceActive ? "Stop voice conversation" : "Talk to Sir Vibes"}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {voiceActive
            ? <path d="M7 7h10v10H7z" fill="currentColor"/>
            : <>
                <rect x="9" y="3" width="6" height="12" rx="3" fill="none" stroke="currentColor" strokeWidth="2"/>
                <path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-4 0h8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
              </>}
        </svg>
        <span>{voiceActive ? "Listening" : "Talk to me"}</span>
      </button>
    </div>
  );
}
