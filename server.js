const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const app = express();
app.disable('x-powered-by');

const server = http.createServer(app);
const io = new Server(server);

// Serve static UI
app.use(express.static(path.join(__dirname, 'public')));

// Set up SQLite Database (Persists in chat_history.db alongside server.js)
const dbPath = path.join(__dirname, 'chat_history.db');
let dbReady = false;

const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('Error opening database:', err.message);
        process.exit(1);
    }
    console.log('✅ Connected to SQLite database.');
    db.serialize(() => {
        db.run(`CREATE TABLE IF NOT EXISTS packets (
            packetId TEXT PRIMARY KEY,
            senderId TEXT,
            senderAlias TEXT,
            room TEXT,
            cipherType TEXT,
            payload TEXT,
            keyHash TEXT,
            cryptoExecMs TEXT,
            timestamp TEXT,
            server_time DATETIME DEFAULT CURRENT_TIMESTAMP
        )`, (createErr) => {
            if (createErr) {
                console.error('Error creating packets table:', createErr.message);
                return;
            }
            db.run(`CREATE INDEX IF NOT EXISTS idx_packets_room ON packets(room)`, (idxErr) => {
                if (idxErr) {
                    console.error('Error creating room index:', idxErr.message);
                }
                dbReady = true;
            });
        });
    });
});

// Lightweight health check endpoint
app.get('/api/health', (req, res) => {
    res.json({
        status: dbReady ? 'ok' : 'initializing',
        uptimeSeconds: Math.floor(process.uptime()),
        database: dbReady ? 'connected' : 'pending'
    });
});

function isNonEmptyString(val) {
    return typeof val === 'string' && val.trim().length > 0;
}

io.on('connection', (socket) => {
    console.log(`🔌 User connected: ${socket.id}`);

    // When user joins a room, fetch the latest 100 encrypted packets from DB in chronological order
    socket.on('room:join', (roomName) => {
        if (!isNonEmptyString(roomName)) return;
        const cleanRoom = roomName.trim();
        socket.join(cleanRoom);
        console.log(`${socket.id} joined ${cleanRoom}`);

        db.all(
            `SELECT * FROM (
                SELECT packetId, senderId, senderAlias, room, cipherType, payload, keyHash, cryptoExecMs, timestamp, server_time
                FROM packets
                WHERE room = ?
                ORDER BY rowid DESC
                LIMIT 100
            ) ORDER BY rowid ASC`,
            [cleanRoom],
            (err, rows) => {
                if (err) {
                    console.error('DB History Query Error:', err.message);
                    return;
                }
                socket.emit('chat:history', { room: cleanRoom, rows: rows || [] });
            }
        );
    });

    // Receive encrypted packet and store it in database
    socket.on('chat:transmit', (packet) => {
        if (
            !packet ||
            typeof packet !== 'object' ||
            !isNonEmptyString(packet.packetId) ||
            !isNonEmptyString(packet.room) ||
            !isNonEmptyString(packet.cipherType) ||
            typeof packet.payload !== 'string'
        ) {
            socket.emit('chat:error', { message: 'Invalid encrypted packet format.' });
            return;
        }

        // IMPORTANT: The server ONLY sees the ciphertext payload and metadata. Plaintext is never here!
        const sql = `INSERT OR IGNORE INTO packets (
            packetId, senderId, senderAlias, room, cipherType, payload, keyHash, cryptoExecMs, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;

        const params = [
            String(packet.packetId),
            String(packet.senderId || ''),
            String(packet.senderAlias || 'Unknown'),
            String(packet.room).trim(),
            String(packet.cipherType),
            packet.payload,
            String(packet.keyHash || ''),
            String(packet.cryptoExecMs || '0.000'),
            String(packet.timestamp || '')
        ];

        db.run(sql, params, function (err) {
            if (err) {
                console.error('DB Insert Error:', err.message);
                socket.emit('chat:error', { message: 'Failed to persist encrypted packet.' });
                return;
            }
            // Broadcast to everyone else in the room
            socket.to(params[3]).emit('chat:receive', packet);
        });
    });

    // Purge Command (Deletes room history from DB)
    socket.on('session:purge', (roomName) => {
        if (!isNonEmptyString(roomName)) return;
        const cleanRoom = roomName.trim();

        db.run(`DELETE FROM packets WHERE room = ?`, [cleanRoom], (err) => {
            if (err) {
                console.error('DB Purge Error:', err.message);
                socket.emit('chat:error', { message: 'Failed to purge room history.' });
                return;
            }
            io.to(cleanRoom).emit('session:purged', { room: cleanRoom });
            console.log(`🗑️ Database purged for room: ${cleanRoom}`);
        });
    });

    socket.on('disconnect', () => {
        console.log(`🔴 User disconnected: ${socket.id}`);
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
});

function gracefulShutdown(signal) {
    console.log(`\nReceived ${signal}. Closing server and SQLite connection...`);
    server.close(() => {
        db.close((err) => {
            if (err) {
                console.error('Error closing SQLite database:', err.message);
                process.exit(1);
            }
            console.log('✅ Server and database closed cleanly.');
            process.exit(0);
        });
    });
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
