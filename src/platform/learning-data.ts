import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  type Firestore
} from "firebase/firestore";
import { db } from "./firebase";

export type TutorMode = "Explain" | "Practice" | "Summarise" | "Homework help";
export type MessageRole = "user" | "assistant";

export interface StudySession {
  id: string;
  title: string;
  subject: string;
  topic: string;
  level: string;
  mode: TutorMode;
  messageCount: number;
  lastMessage: string;
  createdAt: number;
  updatedAt: number;
}

export interface StudyMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: number;
}

function database(): Firestore {
  if (!db) throw new Error("Firebase is not configured.");
  return db;
}

function sessions(uid: string) {
  return collection(database(), "users", uid, "studySessions");
}

function messages(uid: string, sessionId: string) {
  return collection(database(), "users", uid, "studySessions", sessionId, "messages");
}

export async function ensureUserProfile(input: {
  uid: string;
  email: string | null;
  displayName: string | null;
}): Promise<void> {
  const profile = doc(database(), "users", input.uid);
  const existing = await getDoc(profile);
  const now = Date.now();

  if (!existing.exists()) {
    await setDoc(profile, {
      email: input.email || "",
      displayName: input.displayName || "",
      createdAt: now,
      updatedAt: now
    });
    return;
  }

  await setDoc(profile, {
    email: input.email || "",
    displayName: input.displayName || "",
    updatedAt: now
  }, { merge: true });
}

export async function listStudySessions(uid: string): Promise<StudySession[]> {
  const result = await getDocs(query(sessions(uid), orderBy("updatedAt", "desc"), limit(50)));
  return result.docs.map((item) => {
    const value = item.data();
    return {
      id: item.id,
      title: String(value.title || "Study session"),
      subject: String(value.subject || "General"),
      topic: String(value.topic || ""),
      level: String(value.level || "Self-study"),
      mode: (value.mode || "Explain") as TutorMode,
      messageCount: Number(value.messageCount || 0),
      lastMessage: String(value.lastMessage || ""),
      createdAt: Number(value.createdAt || 0),
      updatedAt: Number(value.updatedAt || 0)
    };
  });
}

export async function createStudySession(
  uid: string,
  input: { subject: string; topic: string; level: string; mode: TutorMode }
): Promise<StudySession> {
  const now = Date.now();
  const title = input.topic.trim() || input.subject + " study session";
  const item = await addDoc(sessions(uid), {
    title,
    subject: input.subject,
    topic: input.topic.trim(),
    level: input.level,
    mode: input.mode,
    messageCount: 0,
    lastMessage: "",
    createdAt: now,
    updatedAt: now
  });

  return {
    id: item.id,
    title,
    subject: input.subject,
    topic: input.topic.trim(),
    level: input.level,
    mode: input.mode,
    messageCount: 0,
    lastMessage: "",
    createdAt: now,
    updatedAt: now
  };
}

export async function listStudyMessages(uid: string, sessionId: string): Promise<StudyMessage[]> {
  const result = await getDocs(query(messages(uid, sessionId), orderBy("createdAt", "asc"), limit(100)));
  return result.docs.map((item) => {
    const value = item.data();
    return {
      id: item.id,
      role: value.role === "assistant" ? "assistant" : "user",
      content: String(value.content || ""),
      createdAt: Number(value.createdAt || 0)
    };
  });
}

export async function appendStudyMessage(
  uid: string,
  sessionId: string,
  role: MessageRole,
  content: string
): Promise<StudyMessage> {
  const cleanContent = content.trim();
  if (!cleanContent) throw new Error("A study message cannot be empty.");

  const now = Date.now();
  const item = await addDoc(messages(uid, sessionId), {
    role,
    content: cleanContent,
    createdAt: now
  });

  await updateDoc(doc(database(), "users", uid, "studySessions", sessionId), {
    messageCount: increment(1),
    lastMessage: cleanContent.slice(0, 180),
    updatedAt: now
  });

  return { id: item.id, role, content: cleanContent, createdAt: now };
}
