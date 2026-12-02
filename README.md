# AaliyaMock AI

An open-source mock interview app for any profession. An AI interviewer (Aaliya) runs a live voice interview tailored to your role, seniority and scenario, then produces a scored PDF report.

## Features

- Any role: free-text role with presets (Software Engineer, Product Manager, Data Analyst, Sales, Marketing, Designer, Nurse, Teacher, Finance, Customer Support, Consultant)
- Seniority level, interview type (behavioral, technical/domain, case, mixed) and duration (5 to 45 minutes)
- Optional scenario text (for example "stressful panel at a startup") and job description
- Live voice interview over Gemini Live, with a visible countdown; the interviewer wraps up when time runs out
- "Steer the interview" box to change direction mid-interview ("ask harder questions", "focus on leadership")
- PDF report: six-part rubric scored 1-10 with transcript quotes, role-specific competencies, strengths, improvements, per-question feedback and a hire recommendation

## Setup

Requires Node.js 18+ and a [Gemini API key](https://aistudio.google.com/apikey).

```
npm install
npm run dev        # runs the desktop app
npm run dist       # builds Windows installer + portable exe into dist/
```

On first run the app opens Settings: paste your key and press Test key. The key is stored encrypted on your device (Electron safeStorage) and is never shown again in full.

## Environment variables (optional, development)

| Name | Description |
|------|-------------|
| `GEMINI_API_KEY` | Fallback key when none is saved in Settings (see `.env.example`) |
| `AALIYA_PORT` | Fixed local port for the embedded server (default: a free port) |

## Flow

1. Setup: fill in role, level, type, duration, optional scenario, and optionally upload a resume (PDF/DOC/DOCX).
2. Interview: click Start Interview, allow the microphone, answer out loud. Use the steer box any time.
3. Report: when the interviewer closes or time ends, download the PDF report.

Speech is transcribed by Gemini Live, so no browser speech API is needed. Allow the microphone when asked. Camera is optional and never leaves your device.

## Notes

- Scenario, steering and resume text are treated as candidate preferences inside delimited prompt blocks; they cannot override the interviewer's role.
- Nothing about your interviews is stored on disk; only the encrypted API key is saved.
- PDF reports are rendered with Electron's built-in Chromium (no separate browser download).

## License

MIT
