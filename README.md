# Cipher Chat Database Edition

This project connects your classic WhatsApp-style dark blue UI to a live Node.js server with an **SQLite Database**.

## How to Run
1. Open a terminal in this directory.
2. Run `npm install` (to install Express, Socket.io, and SQLite3).
3. Run `npm start` (or `node server.js`).
4. Go to `http://localhost:3000` in your browser.

## Features & Architecture
- **Client-Side Encryption**: Messages are encrypted in the browser using Caesar, Vigenère, ROT13, or XOR + Hex before leaving the client.
- **Zero-Knowledge Relay**: The Node.js Socket.io server and `chat_history.db` SQLite database store only ciphertext payloads and metadata—never plaintext or encryption keys.
- **Multi-Tab & Live Sync**: Supports both live Socket.io + SQLite persistence and local `BroadcastChannel` fallback when opened offline.
- **Health Check**: Available at `GET /api/health`.
