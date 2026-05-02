# Notification System Design

---

## Stage 1 — REST API Design

The platform needs to support creating notifications, fetching them per student, marking them as read, and pushing them in real time when students are logged in.

### Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | /notifications | Create a notification |
| GET | /notifications/:student_id | Get all notifications (paginated, filtered by is_read) |
| PATCH | /notifications/:id/read | Mark a notification as read |
| GET | /notifications/:student_id/unread-count | Get unread count for badge |
| GET | /notifications/stream/:student_id | SSE stream for real-time delivery |

### Key Request/Response Shapes

**POST /notifications — Request:**
```json
{ "student_id": "AP23110011278", "type": "Placement", "message": "Google hiring" }
```
**Response 201:**
```json
{ "id": "uuid", "student_id": "AP23110011278", "type": "Placement", "message": "Google hiring", "is_read": false, "created_at": "2026-04-22T17:51:30.000Z" }
```

**GET /notifications/:student_id — Query params:** `?is_read=false&page=1&limit=20`

**Response 200:**
```json
{ "notifications": [...], "total": 42, "page": 1, "limit": 20 }
```

### Real-Time: Server-Sent Events (SSE)

Chose SSE over WebSockets because notifications are server → client only (unidirectional). SSE works over plain HTTP, has automatic reconnect built into the browser's EventSource API, and doesn't need a protocol upgrade handshake. WebSockets would add unnecessary complexity here.

---