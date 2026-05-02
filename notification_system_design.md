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

## Stage 3 — Query Analysis & Optimisation

### Original Query
```sql
SELECT * FROM notifications
WHERE studentID = 1042 AND isRead = false
ORDER BY createdAt DESC;
```

### Is it accurate?
Yes — the logic is correct. It fetches unread notifications for a student ordered newest first.

### Why is it slow?
1. No index on `(studentID, isRead)` — causes a full scan of 5M rows
2. No LIMIT — returns all unread rows, potentially thousands
3. `SELECT *` fetches all columns including large TEXT fields unnecessarily
4. At 50,000 students all loading on login, this multiplies into catastrophic DB load

### Fixed Query
```sql
SELECT id, type, message, is_read, created_at FROM notifications
WHERE student_id = $1 AND is_read = false
ORDER BY created_at DESC LIMIT 20;
```

### Is "add indexes on every column" good advice?
No. Every index must be updated on every INSERT/UPDATE/DELETE. More indexes = slower writes, more disk usage, more VACUUM overhead, and the query planner can get confused picking the wrong index. Only index columns used in WHERE, ORDER BY, or JOIN.

### Adding notification_type enum + query

```sql
ALTER TABLE notifications ADD COLUMN notification_type notification_type;

-- Students who got a Placement notification in last 7 days:
SELECT DISTINCT student_id FROM notifications
WHERE notification_type = 'Placement'
  AND created_at >= NOW() - INTERVAL '7 days';
```

---

## Stage 4 — Pagination & Performance

The DB is getting overwhelmed because all notifications are fetched on every page load with no limit.

### Option 1: Cursor-based pagination (recommended)
Use the `created_at` of the last seen notification as a cursor instead of OFFSET.

```sql
SELECT id, type, message, is_read, created_at FROM notifications
WHERE student_id = $1 AND created_at < $cursor
ORDER BY created_at DESC LIMIT 20;
```

**Pros:** O(log n) with index, consistent performance at any scale, stable results with new inserts.
**Cons:** Can't jump to arbitrary page numbers.

### Option 2: OFFSET-based pagination
Simple to implement, supports page numbers in UI. But `OFFSET 1000` still scans the first 1000 rows — degrades badly at scale.

### Option 3: Redis cache for unread count
Cache unread count per student in Redis with 30s TTL. Invalidate on new notification insert. Near-zero DB reads for badge counts across 50,000 students.

### Recommendation
Use cursor pagination for the notification list + Redis cache for unread count. SSE from Stage 1 handles real-time — no polling needed.

---

## Stage 5 — Reliable Bulk Notification Sending

### Original pseudocode problems
```
for student_id in student_ids:
  send_email(student_id, message)
  save_to_db(student_id, message)
  push_to_app(student_id, message)
```

1. **Sequential** — 50,000 students × 100ms = 83 minutes. Way too slow.
2. **No retry** — email failure at student 200 leaves 49,800 unnotified with no recovery.
3. **No atomicity** — email fails → DB save never happens → notification lost with no record.
4. **No failure tracking** — no way to know which students were missed.
5. **Blocking** — synchronous operations block the event loop for the entire run.

### Should DB save and email happen together?
Yes, but in the right order:
1. **Save to DB first** (status = `pending`) — never lose the intent to notify
2. **Queue email job** via BullMQ — async, parallel, with automatic retry
3. **Update DB to `sent`** after success
4. **Push to app via SSE** after DB save

### Redesigned approach (pseudocode)
- Bulk insert all 50,000 records in a single DB transaction with status `pending`
- Add all student IDs to a BullMQ job queue
- 20 parallel workers process jobs — each sends email, pushes to app, updates DB to `sent`
- Failed jobs automatically retry 3 times with exponential backoff
- After 3 failures, job goes to dead-letter queue for manual inspection
- All failures logged with student_id for targeted retry

**Result:** ~50x faster, full failure tracking, no data loss, no blocking.

---

## Stage 6 — Priority Inbox Implementation

### Scoring Formula

```
priority_score = (type_weight × 0.6) + (recency_score × 0.4)
```

| Type | Weight |
|------|--------|
| Placement | 3 |
| Result | 2 |
| Event | 1 |

```
recency_score = 10 / (hours_since_created + 1)
```

A brand-new notification scores 10 on recency, decaying over time. A fresh Event can outrank an old Placement — recency matters.

### Implementation

Fetches from `GET http://20.207.122.201/evaluation-service/notifications` with Bearer token, scores each notification, sorts descending, returns top N.

```javascript
const axios = require("axios");
const { log } = require("../logging_middleware/logger");
const { getAuthHeaders } = require("../logging_middleware/auth");

const logger = {
  info: (msg) => log("backend", "info", "service", msg),
  error: (msg) => log("backend", "error", "service", msg),
};

const API_URL = "http://20.207.122.201/evaluation-service/notifications";
const TYPE_WEIGHT = { Placement: 3, Result: 2, Event: 1 };

function priorityScore(notification) {
  const typeWeight = TYPE_WEIGHT[notification.Type] || 1;
  const hoursAgo = (Date.now() - new Date(notification.Timestamp).getTime()) / 3600000;
  const recencyScore = 10 / (hoursAgo + 1);
  return typeWeight * 0.6 + recencyScore * 0.4;
}

async function getTopNNotifications(n) {
  logger.info("Fetching notifs for priority inbox");

  const headers = await getAuthHeaders();
  const res = await axios.get(API_URL, { headers });
  const notifications = res.data.notifications;
  logger.info("Fetched " + notifications.length + " notifs");

  const scored = notifications
    .map((notif) => ({ ...notif, _score: priorityScore(notif) }))
    .sort((a, b) => b._score - a._score)
    .slice(0, n);

  logger.info("Top " + n + " priority computed");
  scored.forEach((n, i) => {
    logger.info("#" + (i + 1) + " " + n.Type + " s=" + n._score.toFixed(2));
  });

  return scored;
}

const N = parseInt(process.argv[2], 10) || 10;

getTopNNotifications(N)
  .then((results) => {
    console.log("\nTop " + N + " Priority Notifications\n");
    results.forEach((n, i) => {
      const rank = String(i + 1).padStart(2, " ");
      console.log(rank + ". [" + n.Type + "] " + n.Message);
      console.log("    Score: " + n._score.toFixed(4) + " | " + n.Timestamp);
      console.log("");
    });
    console.log("Scoring: type*0.6 + recency*0.4");
  })
  .catch((err) => {
    logger.error("Priority inbox failed: " + err.message);
    console.error("Failed:", err.message);
    process.exit(1);
  });
```

### Maintaining Top N Efficiently as New Notifications Arrive

Re-sorting the full list on every new notification is O(n log n) — wasteful at scale.

**Better approach: Min-heap of size N**
- For each new notification, compute its score
- If heap size < N → push directly
- If score > heap minimum → pop minimum, push new notification
- Otherwise → discard (doesn't make top N)

This is O(log N) per notification — effectively O(1) since N is fixed (10, 15, 20 etc).

Since recency decays over time, re-score and rebuild the heap every 5 minutes via a `setInterval` to keep rankings fresh even without new arrivals.