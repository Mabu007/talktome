import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User
} from "firebase/auth";
import { auth, firebaseConfigured } from "./platform/firebase";
import {
  appendStudyMessage,
  createStudySession,
  ensureUserProfile,
  listStudyMessages,
  listStudySessions,
  type StudyMessage,
  type StudySession,
  type TutorMode
} from "./platform/learning-data";
import "./learning.css";

type View = "home" | "tutor" | "subjects" | "progress";
type AuthMode = "signin" | "signup";

const subjects = [
  { name: "Mathematics", detail: "Numbers, algebra, geometry and problem-solving", symbol: "∑" },
  { name: "Physical Sciences", detail: "Physics, chemistry and the world around us", symbol: "⚛" },
  { name: "Life Sciences", detail: "Biology, cells, systems and living things", symbol: "⌘" },
  { name: "Computer Science", detail: "Programming, algorithms and technology", symbol: "{ }" },
  { name: "English", detail: "Language, literature, writing and communication", symbol: "A" },
  { name: "History", detail: "People, events, causes and consequences", symbol: "◷" },
  { name: "Economics", detail: "Markets, money and how economies work", symbol: "↗" },
  { name: "Business Studies", detail: "Entrepreneurship, management and strategy", symbol: "◇" }
];

const modes: TutorMode[] = ["Explain", "Practice", "Summarise", "Homework help"];
const levels = ["High school", "University", "Self-study", "Professional learning"];

function friendlyError(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error
    ? String((error as { code?: unknown }).code)
    : "";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) {
    return "That email and password combination was not recognised.";
  }
  if (code.includes("email-already-in-use")) return "An account already exists with this email address.";
  if (code.includes("weak-password")) return "Choose a stronger password with at least 8 characters.";
  if (code.includes("invalid-email")) return "Enter a valid email address.";
  if (code.includes("too-many-requests")) return "Too many attempts. Please try again later.";
  if (code.includes("network-request-failed")) return "Network unavailable. Check your internet connection and try again.";
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, string> = {
    home: "M3 10.5 12 3l9 7.5M5.5 9.5V21h13V9.5M9 21v-7h6v7",
    tutor: "M4 5h16v11H9l-5 4V5ZM8 9h8M8 12h5",
    subjects: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
    progress: "M4 19V5M4 19h17M8 15l3-4 3 2 5-7",
    send: "m3 11 18-8-8 18-2.5-7.5L3 11ZM10.5 13.5 21 3",
    mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM6 10v1a6 6 0 0 0 12 0v-1M12 17v4M9 21h6",
    book: "M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5zM4 16a2 2 0 0 1 2-2h14",
    clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2",
    spark: "M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2Z",
    arrow: "M5 12h14M13 6l6 6-6 6",
    logout: "M10 4H4v16h6M14 8l4 4-4 4M8 12h10",
    check: "m5 12 4 4L19 6",
    close: "m6 6 12 12M18 6 6 18",
    play: "m8 5 11 7-11 7z",
    volume: "M4 10v4h3l5 4V6l-5 4H4ZM16 9a5 5 0 0 1 0 6M18.5 6.5a9 9 0 0 1 0 11"
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] || paths.spark}/></svg>;
}

function Brand() {
  return <div className="brand-lockup"><div className="brand-mark"><Icon name="spark" size={21}/></div><div><strong>eSirVibe</strong><small>LEARNING COMPANION</small></div></div>;
}

function Notice({ message, onClose }: { message: string; onClose: () => void }) {
  if (!message) return null;
  return <div className="notice" role="status"><span>{message}</span><button onClick={onClose} aria-label="Dismiss"><Icon name="close" size={15}/></button></div>;
}

function AuthScreen() {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth) return;
    setBusy(true);
    setMessage("");
    try {
      if (mode === "signin") {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } else {
        const result = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const displayName = email.trim().split("@")[0];
        await updateProfile(result.user, { displayName });
      }
    } catch (error) {
      setMessage(friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    if (!auth || !email.trim()) {
      setMessage("Enter your email address first, then choose reset password.");
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setMessage("Password reset email sent. Check your inbox.");
    } catch (error) {
      setMessage(friendlyError(error));
    }
  }

  return <div className="auth-screen">
    <div className="auth-visual">
      <Brand/>
      <div className="auth-story">
        <span className="eyebrow">A BETTER WAY TO LEARN</span>
        <h1>Make difficult things<br/><em>make sense.</em></h1>
        <p>A patient learning companion that explains ideas, works through examples and helps you build real understanding — one question at a time.</p>
        <div className="learning-points"><span><Icon name="check" size={15}/> Learn at your own pace</span><span><Icon name="check" size={15}/> Ask questions in plain language</span><span><Icon name="check" size={15}/> Keep your study sessions</span></div>
      </div>
      <div className="auth-visual-foot">CURIOSITY IS A GOOD PLACE TO START.</div>
    </div>
    <div className="auth-form-side">
      <form className="auth-form" onSubmit={(event) => void submit(event)}>
        <span className="eyebrow">{mode === "signin" ? "WELCOME BACK" : "YOUR LEARNING SPACE"}</span>
        <h2>{mode === "signin" ? "Sign in to continue" : "Create your account"}</h2>
        <p>{mode === "signin" ? "Pick up where your learning left off." : "Your learning history will be saved to your private account."}</p>
        <label>Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required/></label>
        <label>Password<input type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" required/></label>
        {message ? <div className="form-message">{message}</div> : null}
        <button className="button button-primary button-full" disabled={busy}>{busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}<Icon name="arrow" size={16}/></button>
        <div className="auth-links">
          <button type="button" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setMessage(""); }}>{mode === "signin" ? "Create an account" : "I already have an account"}</button>
          {mode === "signin" ? <button type="button" onClick={() => void resetPassword()}>Forgot password?</button> : null}
        </div>
        <small className="auth-secure">Your account and study history are protected by Firebase.</small>
      </form>
    </div>
  </div>;
}

function SetupScreen() {
  return <div className="setup-screen"><Brand/><div className="setup-card">
    <div className="setup-icon"><Icon name="spark" size={24}/></div>
    <span className="eyebrow">ONE-TIME CONFIGURATION</span>
    <h1>Connect your Firebase project.</h1>
    <p>The learning app uses Firebase Authentication for sign-in and Cloud Firestore for private study sessions. Add your Firebase web app settings to the environment before opening the app.</p>
    <div className="env-list"><code>VITE_FIREBASE_API_KEY</code><code>VITE_FIREBASE_AUTH_DOMAIN</code><code>VITE_FIREBASE_PROJECT_ID</code><code>VITE_FIREBASE_APP_ID</code></div>
    <p className="setup-note">Also enable Email/Password in Firebase Authentication and publish the repository's <code>firestore.rules</code> rules.</p>
  </div><small>Firebase is the only application authentication and database platform.</small></div>;
}

function Sidebar({ view, setView, user, onSignOut }: { view: View; setView: (view: View) => void; user: User; onSignOut: () => void }) {
  const links: Array<{ id: View; label: string; icon: string }> = [
    { id: "home", label: "Home", icon: "home" },
    { id: "tutor", label: "Study with tutor", icon: "tutor" },
    { id: "subjects", label: "Subjects", icon: "subjects" },
    { id: "progress", label: "My progress", icon: "progress" }
  ];
  const initials = (user.displayName || user.email || "S").slice(0, 1).toUpperCase();

  return <aside className="sidebar">
    <Brand/>
    <div className="sidebar-caption">YOUR LEARNING</div>
    <nav>{links.map((link) => <button key={link.id} className={"nav-link " + (view === link.id ? "active" : "")} onClick={() => setView(link.id)}><Icon name={link.icon} size={18}/><span>{link.label}</span></button>)}</nav>
    <div className="sidebar-bottom"><div className="profile-row"><div className="profile-avatar">{initials}</div><div className="profile-copy"><strong>{user.displayName || "Learner"}</strong><small>{user.email}</small></div><button className="icon-button" onClick={onSignOut} title="Sign out" aria-label="Sign out"><Icon name="logout" size={16}/></button></div><div className="privacy-label"><i/> Private learning space</div></div>
  </aside>;
}

function PageHeading({ eyebrow, title, detail, action }: { eyebrow: string; title: string; detail: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{detail}</p></div>{action || null}</div>;
}

function SessionCard({ session, onOpen }: { session: StudySession; onOpen: (session: StudySession) => void }) {
  return <button className="session-card" onClick={() => onOpen(session)}>
    <div className="session-subject-icon">{(subjects.find((item) => item.name === session.subject)?.symbol) || "✦"}</div>
    <div className="session-card-copy"><strong>{session.title}</strong><span>{session.subject}{session.topic ? " · " + session.topic : ""}</span><small>{session.messageCount} messages · {new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "short" }).format(new Date(session.updatedAt || Date.now()))}</small></div>
    <Icon name="arrow" size={16}/>
  </button>;
}

function HomeView(props: {
  user: User;
  sessions: StudySession[];
  subject: string;
  setSubject: (value: string) => void;
  topic: string;
  setTopic: (value: string) => void;
  level: string;
  setLevel: (value: string) => void;
  mode: TutorMode;
  setMode: (value: TutorMode) => void;
  onStart: () => void;
  onOpen: (session: StudySession) => void;
  onTutor: () => void;
}) {
  const displayName = props.user.displayName || (props.user.email || "Learner").split("@")[0];
  const messages = props.sessions.reduce((total, session) => total + session.messageCount, 0);
  const subjectCount = new Set(props.sessions.map((session) => session.subject)).size;

  return <div className="page-content">
    <PageHeading eyebrow="YOUR LEARNING SPACE" title={"Good to see you, " + displayName + "."} detail="What would you like to understand today?"/>
    <section className="hero-panel">
      <div className="hero-copy"><span className="hero-tag"><Icon name="spark" size={14}/> YOUR PERSONAL LEARNING COMPANION</span><h2>Understand more.<br/><em>Learn with confidence.</em></h2><p>Ask questions, explore difficult topics and practise until the ideas click. Your tutor adapts to your level and pace.</p><button className="button button-light" onClick={props.onTutor}>Open your tutor <Icon name="arrow" size={16}/></button></div>
      <div className="hero-art"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="hero-book"><Icon name="book" size={48}/></div><span className="floating-note note-one">Curiosity</span><span className="floating-note note-two">Progress</span><span className="floating-star">✦</span></div>
    </section>

    <section className="start-panel">
      <div className="start-panel-head"><div><span className="eyebrow">START A STUDY SESSION</span><h3>What are we learning?</h3></div><span className="start-step">01 / 01</span></div>
      <div className="start-fields">
        <label>Subject<select value={props.subject} onChange={(event) => props.setSubject(event.target.value)}>{subjects.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>
        <label>Topic (optional)<input value={props.topic} onChange={(event) => props.setTopic(event.target.value)} placeholder="e.g. quadratic equations"/></label>
        <label>Your level<select value={props.level} onChange={(event) => props.setLevel(event.target.value)}>{levels.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Learning style<select value={props.mode} onChange={(event) => props.setMode(event.target.value as TutorMode)}>{modes.map((item) => <option key={item}>{item}</option>)}</select></label>
      </div>
      <div className="start-actions"><small>Your tutor will tailor explanations to this subject and level.</small><button className="button button-primary" onClick={props.onStart}>Start learning <Icon name="arrow" size={16}/></button></div>
    </section>

    <div className="stats-row">
      <div className="stat-card"><span>Study sessions</span><strong>{props.sessions.length}</strong><small>Saved learning sessions</small><Icon name="book" size={19}/></div>
      <div className="stat-card"><span>Questions & replies</span><strong>{messages}</strong><small>Messages in your sessions</small><Icon name="tutor" size={19}/></div>
      <div className="stat-card"><span>Subjects explored</span><strong>{subjectCount}</strong><small>Based on your study history</small><Icon name="subjects" size={19}/></div>
    </div>

    <section className="section-block"><div className="section-title"><div><span className="eyebrow">PICK UP WHERE YOU LEFT OFF</span><h3>Recent study sessions</h3></div><button className="text-button" onClick={props.onTutor}>Open tutor <Icon name="arrow" size={14}/></button></div>
      {props.sessions.length ? <div className="session-list">{props.sessions.slice(0, 4).map((session) => <SessionCard key={session.id} session={session} onOpen={props.onOpen}/>)}</div> : <div className="empty-panel"><div className="empty-icon"><Icon name="book" size={22}/></div><strong>Your learning journey starts here.</strong><p>Start a session and ask your first question. Your conversations will appear here.</p></div>}
    </section>
  </div>;
}

function TutorView(props: {
  session: StudySession | null;
  sessions: StudySession[];
  messages: StudyMessage[];
  draft: string;
  setDraft: (value: string) => void;
  busy: boolean;
  voiceListening: boolean;
  onSend: () => void;
  onStop: () => void;
  onVoice: () => void;
  onOpen: (session: StudySession) => void;
  onStart: () => void;
  onSpeak: (text: string) => void;
  onPickPrompt: (text: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [props.messages, props.busy]);

  return <div className="tutor-page">
    <aside className="tutor-history"><div className="history-heading"><div><span className="eyebrow">YOUR LIBRARY</span><h3>Study sessions</h3></div><button className="icon-button" onClick={props.onStart} title="New study session"><Icon name="spark" size={17}/></button></div>
      {props.sessions.length ? props.sessions.map((session) => <button key={session.id} className={"history-item " + (props.session?.id === session.id ? "selected" : "")} onClick={() => props.onOpen(session)}><strong>{session.title}</strong><small>{session.subject} · {session.messageCount} messages</small></button>) : <p className="history-empty">Your saved sessions will appear here.</p>}
    </aside>
    <section className="tutor-chat">
      <header className="chat-header"><div className="tutor-avatar"><Icon name="spark" size={18}/></div><div className="chat-header-copy"><strong>{props.session?.title || "Your learning tutor"}</strong><small>{props.session ? props.session.subject + " · " + props.session.level : "Ask anything you want to understand"}</small></div><span className="online-label"><i/> READY TO LEARN</span></header>
      <div className="chat-scroll" ref={scrollRef}>
        {props.messages.length ? <div className="message-stack">{props.messages.map((message) => <article key={message.id} className={"chat-message " + message.role}><div className="message-avatar">{message.role === "assistant" ? <Icon name="spark" size={15}/> : "You"}</div><div className="message-main"><div className="message-label">{message.role === "assistant" ? "YOUR TUTOR" : "YOU"}</div><div className="message-copy">{message.content || <span className="typing-dots"><i/><i/><i/></span>}</div>{message.role === "assistant" && message.content ? <button className="listen-button" onClick={() => props.onSpeak(message.content)}><Icon name="volume" size={13}/> Listen</button> : null}</div></article>)}</div> : <div className="tutor-welcome"><div className="welcome-symbol"><Icon name="spark" size={27}/></div><span className="eyebrow">LET'S LEARN TOGETHER</span><h2>There are no silly questions.</h2><p>Tell me what you're studying, where you get stuck, or what you want to explore. We'll work through it together.</p><div className="prompt-grid"><button onClick={() => props.onPickPrompt("Explain this topic to me from the beginning, using a simple example.")}>Start with the basics<span>Build a clear foundation</span></button><button onClick={() => props.onPickPrompt("Give me a worked example and explain every step.")}>Show me an example<span>See how it works</span></button><button onClick={() => props.onPickPrompt("Quiz me on this topic, one question at a time.")}>Test my understanding<span>Practise what I know</span></button></div></div>}
      </div>
      <div className="composer-wrap"><form className="composer" onSubmit={(event) => { event.preventDefault(); props.onSend(); }}><textarea rows={1} value={props.draft} onChange={(event) => props.setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); props.onSend(); } }} placeholder="Ask your tutor anything…"/><button type="button" className={"composer-tool " + (props.voiceListening ? "listening" : "")} onClick={props.onVoice} aria-label="Speak your question"><Icon name="mic" size={18}/></button>{props.busy ? <button type="button" className="send-button stop-button" onClick={props.onStop}><Icon name="close" size={16}/></button> : <button type="submit" className="send-button" disabled={!props.draft.trim()} aria-label="Send message"><Icon name="send" size={17}/></button>}</form><div className="composer-foot"><span>{props.voiceListening ? "Listening — speak naturally" : "Enter to send · Shift + Enter for a new line"}</span><span>AI can make mistakes. Check important information.</span></div></div>
    </section>
  </div>;
}

function SubjectsView({ sessions, onChoose }: { sessions: StudySession[]; onChoose: (subject: string) => void }) {
  return <div className="page-content"><PageHeading eyebrow="EXPLORE AND ORGANISE" title="Your subjects." detail="Choose a subject to start learning, or return to a topic you've studied before."/><div className="subject-grid">{subjects.map((subject) => {
    const count = sessions.filter((session) => session.subject === subject.name).length;
    return <button key={subject.name} className="subject-card" onClick={() => onChoose(subject.name)}><div className="subject-symbol">{subject.symbol}</div><strong>{subject.name}</strong><p>{subject.detail}</p><div className="subject-card-foot"><span>{count} {count === 1 ? "session" : "sessions"}</span><Icon name="arrow" size={15}/></div></button>;
  })}</div></div>;
}

function ProgressView({ sessions }: { sessions: StudySession[] }) {
  const totalMessages = sessions.reduce((total, session) => total + session.messageCount, 0);
  const activity = useMemo(() => subjects.map((subject) => ({
    name: subject.name,
    count: sessions.filter((session) => session.subject === subject.name).length
  })).filter((item) => item.count > 0).sort((a, b) => b.count - a.count), [sessions]);

  return <div className="page-content"><PageHeading eyebrow="YOUR LEARNING ACTIVITY" title="Progress you can see." detail="A clear record of the work you've put into understanding new ideas."/>
    <div className="progress-overview"><div className="progress-highlight"><span className="eyebrow">TOTAL STUDY SESSIONS</span><strong>{sessions.length}</strong><p>Every session is another opportunity to understand something new.</p></div><div className="progress-stat"><span>Messages exchanged</span><strong>{totalMessages}</strong><small>Your questions and tutor replies</small></div><div className="progress-stat"><span>Subjects explored</span><strong>{new Set(sessions.map((session) => session.subject)).size}</strong><small>Different areas of learning</small></div></div>
    <section className="section-block"><div className="section-title"><div><span className="eyebrow">BY SUBJECT</span><h3>Where you've been learning</h3></div></div>
      {activity.length ? <div className="activity-list">{activity.map((item) => <div key={item.name} className="activity-row"><span>{item.name}</span><div className="activity-track"><i style={{ width: Math.max(8, (item.count / Math.max(...activity.map((entry) => entry.count))) * 100) + "%" }}/></div><strong>{item.count}</strong></div>)}</div> : <div className="empty-panel"><div className="empty-icon"><Icon name="progress" size={22}/></div><strong>Your progress will grow with every session.</strong><p>Start learning to build a record of the subjects and topics you explore.</p></div>}
    </section>
  </div>;
}

type Recognition = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ 0?: { transcript?: string } }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type RecognitionWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [view, setView] = useState<View>("home");
  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [activeSession, setActiveSession] = useState<StudySession | null>(null);
  const [messages, setMessages] = useState<StudyMessage[]>([]);
  const [subject, setSubject] = useState("Mathematics");
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState("High school");
  const [mode, setMode] = useState<TutorMode>("Explain");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [notice, setNotice] = useState("");
  const recognitionRef = useRef<Recognition | null>(null);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!auth) {
      setAuthLoading(false);
      return;
    }
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);
    });
  }, []);

  useEffect(() => {
    if (!user) {
      setSessions([]);
      setActiveSession(null);
      setMessages([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        await ensureUserProfile({ uid: user.uid, email: user.email, displayName: user.displayName });
        const saved = await listStudySessions(user.uid);
        if (!cancelled) setSessions(saved);
      } catch (error) {
        if (!cancelled) setNotice(friendlyError(error));
      }
    })();
    return () => { cancelled = true; };
  }, [user]);

  useEffect(() => () => {
    recognitionRef.current?.stop();
    requestRef.current?.abort();
    window.speechSynthesis?.cancel();
  }, []);

  const refreshSessions = useCallback(async () => {
    if (!user) return;
    const saved = await listStudySessions(user.uid);
    setSessions(saved);
  }, [user]);

  async function openSession(session: StudySession) {
    if (!user) return;
    setActiveSession(session);
    setSubject(session.subject);
    setTopic(session.topic);
    setLevel(session.level);
    setMode(session.mode);
    setDraft("");
    setView("tutor");
    setMessages([]);
    try {
      const saved = await listStudyMessages(user.uid, session.id);
      setMessages(saved);
    } catch (error) {
      setNotice(friendlyError(error));
    }
  }

  async function startLesson() {
    if (!user) return;
    try {
      const session = await createStudySession(user.uid, { subject, topic, level, mode });
      setActiveSession(session);
      setMessages([]);
      setDraft("");
      setView("tutor");
      await refreshSessions();
    } catch (error) {
      setNotice(friendlyError(error));
    }
  }

  async function sendMessage() {
    const text = draft.trim();
    if (!text || !user || busy) return;
    setDraft("");
    setBusy(true);
    const controller = new AbortController();
    requestRef.current = controller;
    let placeholderId = "";

    try {
      let session = activeSession;
      if (!session) {
        session = await createStudySession(user.uid, { subject, topic, level, mode });
        setActiveSession(session);
      }

      const userMessage = await appendStudyMessage(user.uid, session.id, "user", text);
      const conversation = [...messages, userMessage].slice(-24);
      setMessages(conversation);
      const token = await user.getIdToken();
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token
        },
        body: JSON.stringify({
          messages: conversation.map((message) => ({ role: message.role, content: message.content })),
          subject: session.subject,
          topic: session.topic,
          level: session.level,
          mode: session.mode
        }),
        signal: controller.signal
      });

      if (!response.ok || !response.body) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error || "The tutor could not respond.");
      }

      placeholderId = "pending-" + crypto.randomUUID();
      setMessages((current) => [...current, { id: placeholderId, role: "assistant", content: "", createdAt: Date.now() }]);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let answer = "";
      let streamDone = false;

      while (!streamDone) {
        const chunk = await reader.read();
        buffer += decoder.decode(chunk.value || new Uint8Array(), { stream: !chunk.done });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          const event = JSON.parse(payload) as { type?: string; text?: string; message?: string };
          if (event.type === "delta" && typeof event.text === "string") {
            answer += event.text;
            setMessages((current) => current.map((message) => message.id === placeholderId ? { ...message, content: answer } : message));
          } else if (event.type === "error") {
            throw new Error(event.message || "The tutor stream failed.");
          } else if (event.type === "done") {
            streamDone = true;
          }
        }
        if (chunk.done) streamDone = true;
      }

      if (!answer.trim()) throw new Error("The tutor returned an empty response. Please try again.");
      const assistantMessage = await appendStudyMessage(user.uid, session.id, "assistant", answer);
      setMessages((current) => current.map((message) => message.id === placeholderId ? assistantMessage : message));
      const updatedSession = { ...session, messageCount: session.messageCount + 2, lastMessage: answer.slice(0, 180), updatedAt: Date.now() };
      setActiveSession(updatedSession);
      await refreshSessions();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setNotice(friendlyError(error));
      if (placeholderId) setMessages((current) => current.filter((message) => message.id !== placeholderId));
    } finally {
      setBusy(false);
      requestRef.current = null;
    }
  }

  function stopResponse() {
    requestRef.current?.abort();
    requestRef.current = null;
    setBusy(false);
  }

  function toggleVoice() {
    if (voiceListening) {
      recognitionRef.current?.stop();
      setVoiceListening(false);
      return;
    }
    const recognitionApi = window as RecognitionWindow;
    const SpeechRecognition = recognitionApi.SpeechRecognition || recognitionApi.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setNotice("Voice input is not supported by this browser. Try Chrome or type your question instead.");
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = "en-ZA";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = event.results[event.results.length - 1]?.[0]?.transcript || "";
      if (transcript.trim()) setDraft((current) => current ? current + " " + transcript.trim() : transcript.trim());
    };
    recognition.onerror = () => {
      setVoiceListening(false);
      setNotice("The microphone could not capture your voice. Check browser microphone permissions.");
    };
    recognition.onend = () => setVoiceListening(false);
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setVoiceListening(true);
    } catch {
      setVoiceListening(false);
      setNotice("Voice input could not start. Please try again.");
    }
  }

  function speak(text: string) {
    if (!("speechSynthesis" in window)) {
      setNotice("Speech playback is not available in this browser.");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-ZA";
    utterance.rate = 0.96;
    window.speechSynthesis.speak(utterance);
  }

  async function handleSignOut() {
    if (auth) await signOut(auth);
    setView("home");
    setNotice("");
  }

  if (!firebaseConfigured) return <SetupScreen/>;
  if (authLoading) return <div className="loading-screen"><div className="loading-mark"><Icon name="spark" size={22}/></div><span>Opening your learning space…</span></div>;
  if (!user) return <><AuthScreen/><Notice message={notice} onClose={() => setNotice("")}/></>;

  const title = ({ home: "Home", tutor: "Study with tutor", subjects: "Subjects", progress: "My progress" } as Record<View, string>)[view];

  return <div className="app-shell">
    <Sidebar view={view} setView={setView} user={user} onSignOut={() => void handleSignOut()}/>
    <main className="main-area">
      <header className="topbar"><div className="topbar-title"><span>LEARNING SPACE</span><b>/</b><strong>{title}</strong></div><div className="topbar-right"><span className="privacy-pill"><i/> PRIVATE</span><div className="top-avatar">{(user.displayName || user.email || "S").slice(0, 1).toUpperCase()}</div></div></header>
      <Notice message={notice} onClose={() => setNotice("")}/>
      {view === "home" ? <HomeView user={user} sessions={sessions} subject={subject} setSubject={setSubject} topic={topic} setTopic={setTopic} level={level} setLevel={setLevel} mode={mode} setMode={setMode} onStart={() => void startLesson()} onOpen={(session) => void openSession(session)} onTutor={() => setView("tutor")}/> : null}
      {view === "tutor" ? <TutorView session={activeSession} sessions={sessions} messages={messages} draft={draft} setDraft={setDraft} busy={busy} voiceListening={voiceListening} onSend={() => void sendMessage()} onStop={stopResponse} onVoice={toggleVoice} onOpen={(session) => void openSession(session)} onStart={() => void startLesson()} onSpeak={speak} onPickPrompt={setDraft}/> : null}
      {view === "subjects" ? <SubjectsView sessions={sessions} onChoose={(selected) => { setSubject(selected); setTopic(""); setView("home"); }}/> : null}
      {view === "progress" ? <ProgressView sessions={sessions}/> : null}
    </main>
  </div>;
}

const root = document.getElementById("root");
if (!root) throw new Error("The learning app root element is missing.");
createRoot(root).render(<React.StrictMode><App/></React.StrictMode>);


if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {
    // The learning companion remains usable when offline caching is unavailable.
  });
}
