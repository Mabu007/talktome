# eSirVibe learning companion architecture

## Product invariant

The app is organised around a learner, their subject context and persistent study sessions:

Learner -> Subject / Topic -> Tutor Conversation -> Saved Study Session -> Learning Activity.

The tutor should explain concepts, demonstrate methods, invite practice and help learners reach their own answers. It is not an autonomous computer operator or an execution workspace.

## Frontend

- React + TypeScript + Vite renders the responsive learning dashboard, subject library, tutor conversation and activity view.
- Firebase Authentication provides email/password identity and persistent browser sessions.
- Cloud Firestore stores user profiles, study-session records and message subcollections.
- Browser SpeechRecognition is an optional input method. Browser SpeechSynthesis reads tutor answers aloud when available.
- The PWA service worker caches only the app shell; tutor requests and Firebase data need a network connection.

## Firebase data ownership

The Firestore path is users/{uid}. All learner-specific records are nested under this path:

- users/{uid}: learner profile.
- users/{uid}/studySessions/{sessionId}: subject, topic, level, learning mode, message count and latest activity.
- users/{uid}/studySessions/{sessionId}/messages/{messageId}: conversation messages.

firestore.rules permits access only when request.auth.uid matches the path UID. No shared workspace or cross-user data access is implemented.

## Server and model provider

The Node server exposes health/config endpoints and POST /api/chat.

1. The browser gets a Firebase ID token from the signed-in user.
2. The server verifies the token signature using Google's published Firebase Secure Token certificates and checks the Firebase project issuer, audience, expiry and subject.
3. The server validates the message list and tutor context.
4. It builds a system prompt for the chosen subject, learner level and tutoring mode.
5. It streams the OpenRouter response to the browser as server-sent events.

The OpenRouter key is server-side only. The server does not connect to Firestore and does not use a service account. Firebase client SDK access and Firestore rules own application data access.

## Security boundaries

- Firebase web configuration is public client configuration; Firestore Security Rules are the data boundary.
- Each Firestore read/write occurs under the current authenticated user's UID.
- The server does not trust an arbitrary user ID in a request. It verifies the bearer token and derives identity from its signed claims.
- OpenRouter credentials never leave the server.
- Tutor input is limited in size and role; only user and assistant messages are accepted.
- Tutor output is educational guidance and may be wrong; learners should verify important answers with course material or teachers.

## Local development

Use Node.js 24.12 or newer, configure .env, enable Firebase Email/Password auth, create Firestore and publish firestore.rules. See the repository README for the exact setup.
