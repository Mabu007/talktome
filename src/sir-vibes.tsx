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

  const gazeX = Math.max(-1, Math.min(1, gaze.x));
  const gazeY = Math.max(-1, Math.min(1, gaze.y));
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
            <linearGradient id="sir-flame-fill" gradientUnits="userSpaceOnUse" x1="15" y1="0" x2="225" y2="280">
              <stop offset="0" stopColor="#ff5a00"/>
              <stop offset=".48" stopColor="#ff3d00"/>
              <stop offset="1" stopColor="#f62908"/>
            </linearGradient>
            <clipPath id="sirvibes-left-pupil-clip" clipPathUnits="userSpaceOnUse">
              <ellipse cx="91" cy="174" rx="11.5" ry="18"/>
            </clipPath>
            <clipPath id="sirvibes-right-pupil-clip" clipPathUnits="userSpaceOnUse">
              <ellipse cx="160" cy="174" rx="11.5" ry="18"/>
            </clipPath>
          </defs>

          <g className="sirvibes-flame-shape">
            <path className="sirvibes-flame-left"
              d="M47 164 C27 145 25 117 43 88 C44 111 59 132 81 145 C66 150 55 157 47 164 Z"
              fill="url(#sir-flame-fill)"/>
            <path className="sirvibes-flame-center"
              d="M79 154 C55 124 60 82 91 48 C108 29 128 14 149 5 C130 40 119 71 121 100 C123 122 137 140 158 155 C132 145 104 145 79 154 Z"
              fill="url(#sir-flame-fill)"/>
            <path className="sirvibes-flame-right"
              d="M128 155 C114 126 130 96 160 73 C179 58 199 48 219 41 C199 70 197 95 210 119 C222 141 232 158 230 177 C204 154 168 146 128 155 Z"
              fill="url(#sir-flame-fill)"/>
            <path className="sirvibes-flame-head"
              d="M28 147 C49 119 81 109 114 120 C145 107 181 120 204 146 C230 176 230 214 208 242 C185 269 149 280 110 273 C68 267 35 244 21 211 C11 187 14 165 28 147 Z"
              fill="url(#sir-flame-fill)"/>
          </g>

          <g className="sirvibes-face">
            <g className="sirvibes-eye sirvibes-eye-left">
              <ellipse cx="91" cy="174" rx="28" ry="35" fill="#fff2de"/>
              <g className="sirvibes-eye-pupil-track"
                transform={`translate(${gazeX * 10} ${gazeY * 13})`} clipPath="url(#sirvibes-left-pupil-clip)">
                <ellipse className="sirvibes-eye-pupil" cx="91" cy="174" rx="11.5" ry="18" fill="#080808"/>
                <circle className="sirvibes-eye-highlight" cx="87" cy="168" r="3.2" fill="#fff"/>
              </g>
            </g>
            <g className="sirvibes-eye sirvibes-eye-right">
              <ellipse cx="160" cy="174" rx="28" ry="35" fill="#fff2de"/>
              <g className="sirvibes-eye-pupil-track"
                transform={`translate(${gazeX * 10} ${gazeY * 13})`} clipPath="url(#sirvibes-right-pupil-clip)">
                <ellipse className="sirvibes-eye-pupil" cx="160" cy="174" rx="11.5" ry="18" fill="#080808"/>
                <circle className="sirvibes-eye-highlight" cx="156" cy="168" r="3.2" fill="#fff"/>
              </g>
            </g>
            <g className="sirvibes-mouth">
              <ellipse className="sirvibes-mouth-open" cx="130" cy="227" rx="21" ry={mouthHeight}
                fill="#050505" opacity={mouthOpen ? 1 : 0}/>
              <path className="sirvibes-mouth-rest" d="M112 225 Q130 238 148 225"
                fill="none" stroke="#302018" strokeWidth="5.5" strokeLinecap="round"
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
