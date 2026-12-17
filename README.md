# eSirVibe Learning Companion

eSirVibe is an educational learning companion. Learners choose a subject and topic, ask questions in natural language, work through explanations and examples, practise one question at a time, and return to saved study sessions.

## What the app does

- Personal tutor: subject-aware explanations, worked examples, practice questions, summaries and guided homework help.
- Learner accounts: email/password sign-in through Firebase Authentication.
- Saved learning: study sessions and message history stored in Cloud Firestore under the signed-in learner's UID.
- Progress view: a factual activity record showing sessions, messages and subjects explored. It does not invent mastery scores or time studied.
- Voice: browser speech recognition for dictated questions and system speech synthesis for reading tutor answers aloud. Browser voice support and language availability vary.
- Installable shell: a lightweight PWA shell. The tutor requires an internet connection for OpenRouter and Firebase requests.

The application uses Firebase Authentication and Cloud Firestore for application identity and data. It does not use Supabase. OpenRouter is used only as the server-side language-model provider.

## Stack

- React 18 + TypeScript + Vite
- Firebase JavaScript SDK (modular API), Authentication and Cloud Firestore
- Node.js 24 server / Vercel function
- OpenRouter chat completions (server-side API key)
- Browser SpeechRecognition and SpeechSynthesis where supported

## Firebase setup

1. Create or select a project in the Firebase Console and register a Web App.
2. In Authentication -> Sign-in method, enable Email/Password.
3. Create a Cloud Firestore database.
4. Copy the web app's API key, Auth domain, Project ID and App ID into the VITE_FIREBASE_* variables below.
5. Set FIREBASE_PROJECT_ID to the same project ID. The Node server uses it to verify Firebase ID tokens before forwarding tutor requests.
6. Publish the included Firestore rules:

    firebase deploy --only firestore:rules

The rules restrict every user document and subcollection to the matching authenticated UID. Do not replace them with public read/write rules.

### Environment variables

Copy .env.example to .env and set these values:

| Variable | Purpose |
| --- | --- |
| VITE_FIREBASE_API_KEY | Firebase Web App API key |
| VITE_FIREBASE_AUTH_DOMAIN | Firebase Authentication domain |
| VITE_FIREBASE_PROJECT_ID | Firebase project ID used by the browser |
| VITE_FIREBASE_APP_ID | Firebase Web App ID |
| FIREBASE_PROJECT_ID | Same project ID, used by server-side token verification |
| OPENROUTER_API_KEY | Secret OpenRouter key; server-side only |
| OPENROUTER_MODEL | Model identifier, defaults to openai/gpt-4o-mini |
| APP_URL | Application URL sent as OpenRouter metadata |

Firebase web configuration values are designed to be included in browser apps; protect your data with Authentication and Firestore Security Rules. Never put the OpenRouter key in a VITE_ variable.

For Vercel, configure the four VITE_FIREBASE_* values as build environment variables, and configure FIREBASE_PROJECT_ID and OPENROUTER_API_KEY for the server runtime. The project ID values must match.

## Run locally

Requirements: Node.js 24.12 or newer (Node 24.x).

    npm install
    cp .env.example .env
    # Fill in Firebase and OpenRouter values in .env
    npm run dev

Open http://localhost:5173.

Production-style local run:

    npm run build
    npm start

## Firestore data model

Each learner's data lives below their own document:

    users/{uid}
      studySessions/{sessionId}
        messages/{messageId}

A study session stores its subject, topic, learner level, tutoring mode, message count and latest activity. Messages store their role, text and creation time. The browser accesses Firestore using the signed-in Firebase user; security rules enforce ownership.

## Tutor request security

The browser obtains a Firebase ID token from the current user and sends it as a bearer token to POST /api/chat. The Node server verifies the token signature against Google's rotating Firebase signing certificates and checks the issuer, audience, expiry and project ID before calling OpenRouter. The OpenRouter API key is never sent to the browser.

## Build checks

    npm run check
    npm test
    npm run build
