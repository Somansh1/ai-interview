# ZaraMock AI — Setup & Run Guide

## 1. Install dependencies (first time only)
Open PowerShell, then run:
```
cd D:\ai-mock-interviews
npm install
```

> ⚠️ Puppeteer will download a headless Chrome (~300MB) on first install. This is normal.

## 2. Start the server
```
npm run dev
```
or (without nodemon):
```
npm start
```

## 3. Open the app
Visit: http://localhost:3000

## Flow
1. **Landing page** → Click "Start Mock Interview"
2. **Setup page** → Enter your name, target role, company, paste a JD, upload resume (optional) → Click "Begin Interview"
3. **Interview room** → Click "Start Interview" → Allow microphone → Aaliya speaks, you respond, repeat for ~10 turns
4. **Completion** → Click "Download My Report" → PDF auto-downloads

## Tips
- Use **Google Chrome** for best Speech Recognition support
- Allow microphone permissions when prompted
- If mic doesn't work, a text input fallback appears automatically

## Troubleshooting
| Problem | Fix |
|---------|-----|
| `GEMINI_API_KEY` error | Check `.env` file exists at `D:\ai-mock-interviews\.env` |
| PDF generation slow | Normal on first run — Puppeteer downloads Chrome |
| No mic in Firefox | Use Chrome or use the text input fallback |
| Camera permission denied | The interview still works, camera is optional |
