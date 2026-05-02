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

## Stage 2 — Database Design & Persistence

### Chosen DB: PostgreSQL

Notifications have a fixed, predictable schema — no need for MongoDB's flexibility. We need strong consistency for marking notifications as read (ACID transactions), native ENUM support for `notification_type`, and reliable range queries. PostgreSQL is the right fit.

### Schema

```sql
CREATE TYPE notification_type AS ENUM ('Event', 'Result', 'Placement');

CREATE TABLE notifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id  VARCHAR(50) NOT NULL,
  type        notification_type NOT NULL,
  message     TEXT NOT NULL,
  is_read     BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_student_id ON notifications(student_id);
CREATE INDEX idx_notifications_student_unread ON notifications(student_id, created_at DESC) WHERE is_read = false;
CREATE INDEX idx_notifications_type ON notifications(type, created_at DESC);
```

### Problems as Data Volume Grows

1. Full table scans without indexes → slow at 5M rows
2. OFFSET pagination degrades at large page numbers
3. Write amplification — too many indexes slow down INSERTs
4. Index bloat from deleted/updated rows needs regular VACUUM
5. Large result sets without LIMIT exhaust DB memory

### Queries

**SQL — fetch unread notifications:**
```sql
SELECT id, type, message, is_read, created_at FROM notifications
WHERE student_id = $1 AND is_read = false
ORDER BY created_at DESC LIMIT 20;
```

**MongoDB equivalent:**
```js
db.notifications.find({ student_id: "AP23110011278", is_read: false })
  .sort({ created_at: -1 }).limit(20)
```

---