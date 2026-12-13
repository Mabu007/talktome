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

export function SirVibes({ mood, line, voiceActive, voiceLevel, gaze, position, onMove, onTalkToggle }: SirVibesProps) {
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<{ pointerId: number; x: number; y: number; position: SirVibesPosition } | null>(null);

  const beginDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    dragStart.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, position };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const moveDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = dragStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    onMove({ x: start.position.x + event.clientX - start.x, y: start.position.y + event.clientY - start.y });
  };
  const endDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (dragStart.current?.pointerId === event.pointerId) {
      dragStart.current = null;
      setDragging(false);
    }
  };

  const pupilLeftX = 67 + gaze.x * 5;
  const pupilRightX = 113 + gaze.x * 5;
  const pupilY = 80 + gaze.y * 3.5;
  const curious = mood === "confused";
  const eyebrowLeft = curious ? "M55 64 Q65 55 76 64" : mood === "thinking" ? "M55 62 Q65 58 76 64" : "M55 66 Q65 62 76 66";
  const eyebrowRight = curious ? "M102 64 Q113 55 124 64" : mood === "thinking" ? "M102 64 Q113 58 124 62" : "M102 66 Q113 62 124 66";
  const mouthOpen = mood === "speaking";
  const mouthRadius = Math.max(5, Math.min(14, 5 + voiceLevel * 9));

  return (
    <div className={["sirvibes-floating", "mood-" + mood, dragging ? "is-dragging" : ""].join(" ")}
      style={{ left: position.x + "px", top: position.y + "px" }}
      aria-label="Sir Vibes, your eSirVibe workspace companion">
      <div className="sirvibes-bubble" role="status" aria-live="polite">
        <span className="sirvibes-bubble-label">SIR VIBES</span>
        <span className="sirvibes-bubble-line">{line}</span>
      </div>

      <div className="sirvibes-widget">
        <div className="sirvibes-topline">
          <button className="sirvibes-grab" type="button" aria-label="Drag Sir Vibes around the canvas" title="Drag Sir Vibes"
            onPointerDown={beginDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="5" cy="4" r="1.1"/><circle cx="11" cy="4" r="1.1"/>
              <circle cx="5" cy="8" r="1.1"/><circle cx="11" cy="8" r="1.1"/>
              <circle cx="5" cy="12" r="1.1"/><circle cx="11" cy="12" r="1.1"/>
            </svg>
          </button>
          <span className="sirvibes-name">Sir Vibes</span>
          <span className={"sirvibes-state-dot " + (voiceActive ? "online" : "")}/>
        </div>

        <svg className="sirvibes-avatar-svg" viewBox="0 0 180 214" role="img"
          aria-label={mood === "speaking" ? "Sir Vibes is speaking" : mood === "listening" ? "Sir Vibes is listening" : "Sir Vibes"}>
          <defs>
            <linearGradient id="sir-shell-gradient" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#8e80ef"/><stop offset=".55" stopColor="#5f58c9"/><stop offset="1" stopColor="#363b83"/>
            </linearGradient>
            <linearGradient id="sir-face-gradient" x1="0" y1="0" x2=".8" y2="1">
              <stop offset="0" stopColor="#f8fbff"/><stop offset="1" stopColor="#dce8ff"/>
            </linearGradient>
            <linearGradient id="sir-body-gradient" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#5f5dd0"/><stop offset="1" stopColor="#303b78"/>
            </linearGradient>
            <radialGradient id="sir-core-glow">
              <stop offset="0" stopColor="#c4f7ff" stopOpacity=".95"/><stop offset="1" stopColor="#80a9ff" stopOpacity="0"/>
            </radialGradient>
            <filter id="sir-soft-glow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="5"/></filter>
          </defs>

          <ellipse cx="91" cy="198" rx="49" ry="8" fill="#6b61c8" opacity=".12"/>
          <g className="sirvibes-antenna">
            <path d="M90 29 V16" stroke="#5960b9" strokeWidth="5" strokeLinecap="round"/>
            <circle cx="90" cy="12" r="9" fill="#91ecff" opacity=".34" filter="url(#sir-soft-glow)"/>
            <circle cx="90" cy="12" r="5.5" fill="#8eeaff" stroke="#fff" strokeWidth="1.5"/>
            <circle cx="88.5" cy="10.5" r="1.6" fill="#fff"/>
          </g>

          <g className="sirvibes-arms">
            <path d="M53 153 Q33 154 28 173" fill="none" stroke="#514eae" strokeWidth="12" strokeLinecap="round"/>
            <path d="M127 153 Q147 154 152 173" fill="none" stroke="#514eae" strokeWidth="12" strokeLinecap="round"/>
            <circle cx="27" cy="176" r="8" fill="#83dff4" stroke="#4c4cad" strokeWidth="3"/>
            <circle cx="153" cy="176" r="8" fill="#83dff4" stroke="#4c4cad" strokeWidth="3"/>
          </g>

          <g className="sirvibes-body">
            <path d="M54 143 Q90 132 126 143 L137 184 Q139 195 126 198 H54 Q41 195 43 184 Z"
              fill="url(#sir-body-gradient)" stroke="#343a80" strokeWidth="3"/>
            <path d="M66 148 Q90 157 114 148" fill="none" stroke="#a6a4ff" strokeWidth="2.5" opacity=".75"/>
            <rect x="74" y="164" width="32" height="23" rx="8" fill="#252f70" stroke="#8d8afb" strokeWidth="1.5"/>
            <circle cx="90" cy="175" r="6" fill="url(#sir-core-glow)"/><circle cx="90" cy="175" r="3.1" fill="#a5f3ff"/>
            <path d="M69 198 L64 205 M111 198 L116 205" stroke="#353a7f" strokeWidth="8" strokeLinecap="round"/>
          </g>

          <g className="sirvibes-head">
            <rect x="13" y="72" width="20" height="39" rx="9" fill="#5555b5" stroke="#3c418a" strokeWidth="2.5"/>
            <rect x="147" y="72" width="20" height="39" rx="9" fill="#5555b5" stroke="#3c418a" strokeWidth="2.5"/>
            <rect x="18" y="82" width="7" height="18" rx="3.5" fill="#8feaff"/>
            <rect x="155" y="82" width="7" height="18" rx="3.5" fill="#8feaff"/>
            <rect x="28" y="27" width="124" height="123" rx="42" fill="url(#sir-shell-gradient)" stroke="#353b84" strokeWidth="3.5"/>
            <path d="M47 43 Q90 24 133 44" fill="none" stroke="#c5bfff" strokeWidth="4" strokeLinecap="round" opacity=".7"/>
            <rect x="40" y="41" width="100" height="94" rx="30" fill="url(#sir-face-gradient)" stroke="#aab6f2" strokeWidth="2"/>
            <path d="M49 51 Q90 42 131 51" fill="none" stroke="#fff" strokeWidth="2" opacity=".7"/>

            <g className="sirvibes-eyebrows">
              <path d={eyebrowLeft} fill="none" stroke="#444879" strokeWidth="4.2" strokeLinecap="round"/>
              <path d={eyebrowRight} fill="none" stroke="#444879" strokeWidth="4.2" strokeLinecap="round"/>
            </g>

            <g className="sirvibes-eyes">
              <ellipse cx="67" cy="82" rx="12" ry="14" fill="#fff" stroke="#b9c7ec" strokeWidth="1.2"/>
              <ellipse cx="113" cy="82" rx="12" ry="14" fill="#fff" stroke="#b9c7ec" strokeWidth="1.2"/>
              <circle cx={pupilLeftX} cy={pupilY} r="6.5" fill="#30365f"/>
              <circle cx={pupilRightX} cy={pupilY} r="6.5" fill="#30365f"/>
              <circle cx={pupilLeftX - 2} cy={pupilY - 2.4} r="2" fill="#fff"/>
              <circle cx={pupilRightX - 2} cy={pupilY - 2.4} r="2" fill="#fff"/>
              <path d="M54 94 Q67 100 78 94 M102 94 Q113 100 126 94" fill="none" stroke="#8c98d2" strokeWidth="1.3" opacity=".5"/>
            </g>

            <g className="sirvibes-cheeks">
              <ellipse cx="52" cy="105" rx="8" ry="4" fill="#ff9fbd" opacity=".42"/>
              <ellipse cx="128" cy="105" rx="8" ry="4" fill="#ff9fbd" opacity=".42"/>
            </g>

            <g className="sirvibes-mouth">
              <path className="sirvibes-mouth-smile"
                d={mood === "confused" ? "M77 117 Q88 109 99 117" : mood === "happy" ? "M76 111 Q90 130 104 111" : "M78 115 Q90 123 102 115"}
                fill="none" stroke="#4a477d" strokeWidth="3.5" strokeLinecap="round" opacity={mouthOpen ? 0 : 1}/>
              <ellipse className="sirvibes-mouth-open" cx="90" cy="116" rx="9" ry={mouthRadius}
                fill="#39345f" opacity={mouthOpen ? 1 : 0}/>
              <path d="M84 121 Q90 126 96 121" fill="none" stroke="#ff7eae" strokeWidth="2.5"
                strokeLinecap="round" opacity={mouthOpen ? 1 : 0}/>
            </g>
            <circle cx="90" cy="143" r="3" fill="#94eaff" opacity=".9"/>
          </g>

          <g className="sirvibes-sparkles" fill="#92eaff">
            <path d="M17 43 L19 49 L25 51 L19 53 L17 59 L15 53 L9 51 L15 49 Z"/>
            <path d="M160 35 L162 40 L167 42 L162 44 L160 49 L158 44 L153 42 L158 40 Z"/>
          </g>
        </svg>

        <button className={"sirvibes-talk " + (voiceActive ? "is-listening" : "")}
          type="button" onClick={onTalkToggle} aria-pressed={voiceActive}
          aria-label={voiceActive ? "Stop talking to Sir Vibes" : "Talk to Sir Vibes"}
          title={voiceActive ? "Stop voice conversation" : "Talk to Sir Vibes"}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {voiceActive
              ? <path d="M7 7h10v10H7z" fill="currentColor"/>
              : <><rect x="9" y="3" width="6" height="12" rx="3" fill="none" stroke="currentColor" strokeWidth="2"/>
                  <path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-4 0h8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></>}
          </svg>
          <span>{voiceActive ? "Listening" : "Talk to me"}</span>
        </button>
      </div>
    </div>
  );
}
