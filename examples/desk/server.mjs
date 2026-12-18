import { autoForward } from "./auto-forward.mjs";
import { createQueue, send, validate } from "./schedule.mjs";
import { createServer } from "node:http";
import { formatForward } from "./forward.js";
import { templateStore } from "./templates.mjs";
import { sessionStore } from "./session.mjs";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Zalo, ThreadType, LoginQRCallbackEventType as Event } from "zca-js";

const port = Number(process.env.PORT || 3210);
const bindAddress = process.env.DESK_BIND || "127.0.0.1";
const publicUrl = new URL(process.env.DESK_ORIGIN || `http://127.0.0.1:${port}`);
const { host, origin } = publicUrl;
const dataDir = process.env.DESK_DATA_DIR || `.dev/desk-${port}`;
const savedSession = sessionStore(dataDir);
function fresh() {
    return { key: randomUUID(), stage: "idle", groups: [], messages: [], revision: 0, live: false, count: 0 };
}
let session = fresh();

function reset() {
    const old = session;
    session = fresh();
    old.abort?.();
    old.api?.listener.stop();
}
function record(s, m) {
    const { data: d, threadId, isSelf, type } = m;
    const content = d.content;
    const item = {
        id: String(d.msgId || d.cliMsgId),
        thread: String(threadId),
        group: type === ThreadType.Group,
        forwardId: type === ThreadType.User && typeof content === "string" && content.trim() ? randomUUID() : undefined,
        own: isSelf,
        name: d.dName || "Zalo",
        time: Number(d.ts) || Date.now(),
        text:
            typeof content === "string"
                ? content
                : String(content?.title || (d.msgType === "chat.photo" ? "[Hình ảnh]" : "[Tệp đính kèm]")),
    };
    if (s.messages.some((x) => x.thread === item.thread && x.group === item.group && x.id === item.id)) return;
    s.messages.push(item);
    s.messages.sort((a, b) => a.time - b.time);
    if (s.messages.length > 600) s.messages.shift();
    s.revision++;
    return item;
}
async function loadFriends(s) {
    const friends = await s.api.getAllFriends();
    s.friends = new Map();
    for (const friend of friends) {
        const id = String(friend.userId);
        if (/^\d+$/.test(id) && id !== String(s.api.getOwnId())) {
            s.friends.set(id, friend.displayName || friend.zaloName || id);
        }
    }
    return s.friends;
}
async function deliver(s, id, message) {
    const result = await s.api.forwardMessage({ message }, [id], ThreadType.User);
    const sent = result.success?.[0];
    if (!sent?.msgId || result.fail?.length) throw Error("Forward not confirmed");
    record(s, {
        threadId: id,
        type: ThreadType.User,
        isSelf: true,
        data: { msgId: sent.msgId, content: message, ts: Date.now(), dName: s.name },
    });
}

async function refresh(s) {
    if (s.loading) return;
    s.loading = true;
    s.warning = "";
    try {
        const ids = Object.keys((await s.api.getAllGroups()).gridVerMap);
        const groups = [];
        for (let i = 0; i < ids.length && s === session; i += 20) {
            const batch = ids.slice(i, i + 20);
            const { gridInfoMap } = await s.api.getGroupInfo(batch);
            for (const id of batch) {
                const g = gridInfoMap[id];
                if (g?.name) groups.push({ id, name: g.name, size: g.totalMember });
            }
        }
        s.groups = groups.sort((a, b) => a.name.localeCompare(b.name, "vi"));
        if (groups.length !== ids.length) s.warning = "Một số nhóm chưa tải được. Hãy đồng bộ lại.";
        s.revision++;
    } catch {
        s.warning = "Không thể đồng bộ nhóm. Hãy thử lại.";
    } finally {
        s.loading = false;
    }
}

async function login(s, restore = false) {
    s.stage = restore ? "restoring" : "waiting";
    try {
        const client = new Zalo({ selfListen: true, logging: false });
        let api;
        if (restore) {
            const saved = savedSession.read();
            if (!saved) {
                s.stage = "idle";
                return;
            }
            const { owner, ...credentials } = saved;
            let timeout;
            try {
                api = await Promise.race([
                    client.login(credentials),
                    new Promise((_, reject) => {
                        timeout = setTimeout(() => reject(Error("Restore timed out")), 45000);
                    }),
                ]);
            } finally {
                clearTimeout(timeout);
            }
            if (String(api.getOwnId()) !== owner) throw Error("Unexpected account");
        } else {
            api = await client.loginQR({}, ({ type, data, actions }) => {
                if (s !== session) return actions?.abort();
                s.abort = actions?.abort;
                s.qr = null;
                switch (type) {
                    case Event.QRCodeGenerated:
                        if (!data.image) return actions.abort();
                        s.qr = data.image;
                        s.count++;
                        s.stage = "qr";
                        break;
                    case Event.QRCodeExpired:
                        if (Date.now() - (s.lastQrView || 0) > 30000) return actions.abort();
                        s.stage = "waiting";
                        return actions.retry();
                    case Event.QRCodeScanned:
                        s.stage = "confirm";
                        break;
                    case Event.QRCodeDeclined:
                        return actions.abort();
                }
            });
        }
        if (s !== session) return;
        s.api = api;
        s.templates = templateStore(dataDir, "zalo:" + api.getOwnId());
        s.abort = null;
        s.name = "Zalo " + api.getOwnId();
        api.fetchAccountInfo()
            .then(({ profile }) => {
                s.name = profile.displayName || profile.zaloName || s.name;
            })
            .catch(() => {});
        const l = api.listener;
        s.auto = autoForward(
            dataDir,
            String(api.getOwnId()),
            () => s === session && s.live && s.stage === "ready",
            (id, item) => deliver(s, id, formatForward(item, s.name)),
        );
        void s.auto.restore(() => loadFriends(s));
        l.on("message", (m) => {
            const item = record(s, m);
            if (item && Number(m.data.ts) > 0 && (m.data.msgId || m.data.cliMsgId)) s.auto.receive(item);
        });
        l.on("old_messages", (ms) => ms.forEach((m) => record(s, m)));
        l.on("error", () => {
            s.warning = "Có lỗi khi nhận tin nhắn.";
        });
        l.on("closed", () => {
            s.live = false;
            s.warning = "Đã ngắt kết nối. Đóng Zalo Web ở cửa sổ khác rồi kết nối lại.";
        });
        l.on("cipher_key", () => {
            s.live = true;
            l.requestOldMessages(ThreadType.User);
            l.requestOldMessages(ThreadType.Group);
        });
        l.start();
        try {
            savedSession.save(api);
        } catch {
            s.sessionWarning = "Không lưu được phiên Zalo. Kiểm tra quyền ghi thư mục dữ liệu trước khi khởi động lại.";
        }
        s.stage = "ready";
        await refresh(s);
    } catch {
        s.qr = null;
        s.stage = restore ? "restoreError" : "error";
        s.api?.listener.stop();
        s.api = null;
    }
}

let queue;
const owner = (s) => (s.stage === "ready" ? "zalo:" + s.api.getOwnId() : "demo");
async function action(name, b) {
    const s = session;
    if (name === "state") {
        if (b.viewingQr && b.key === s.key) s.lastQrView = Date.now();
        const { key, stage, qr, count, name: account, revision, warning, loading, live, busy } = s;
        const changed = stage === "ready" && (b.key !== key || revision !== b.revision);
        return {
            key,
            stage,
            qr: b.key === key && b.count === count ? undefined : qr,
            count,
            account,
            revision,
            warning: s.sessionWarning || warning,
            loading,
            live,
            busy,
            autoForward: stage === "ready" ? s.auto.state() : undefined,
            jobs: queue.list(owner(s)),
            templates: stage === "ready" ? s.templates.list() : [],
            ...(changed ? { groups: s.groups, messages: s.messages } : {}),
        };
    }
    if (b.key !== s.key || (s.busy && name !== "autoForward")) throw Error();
    if (name === "draft") return queue.draft(owner(s), b.id);
    if (name === "stagePhotos") {
        if (!Array.isArray(b.photos) || b.photos.length !== 10) throw Error();
        const uploadId = randomUUID();
        s.upload = { uploadId, photos: b.photos };
        setTimeout(() => {
            if (s.upload?.uploadId === uploadId) delete s.upload;
        }, 300000).unref();
        return { uploadId };
    }
    if (b.uploadId && (name === "send" || name === "schedule" || name === "saveTemplate")) {
        if (s.upload?.uploadId !== b.uploadId || !Array.isArray(b.images)) throw Error();
        b.images = s.upload.photos.concat(b.images);
        delete s.upload;
    }
    if (name === "deleteSent") {
        queue.deleteSent(owner(s), b.id);
        return {};
    }
    if (name === "cancel") {
        queue.cancel(owner(s), b.id);
        return {};
    }
    if (name === "send" && s.stage === "idle" && b.demo === true) {
        validate(b, b.targets);
        const results = b.ids.map((id) => ({ id, ok: true }));
        queue.archive("demo", b, b.targets, results);
        return { results };
    }
    if (name === "schedule") {
        if (s.stage === "ready" && b.demo === false) return queue.add(owner(s), b, s.groups);
        if (s.stage === "idle" && b.demo === true && Array.isArray(b.targets)) return queue.add("demo", b, b.targets);
        throw Error();
    }
    if (name === "logout") {
        if (s.stage !== "ready") throw Error();
        savedSession.clear();
        reset();
        return {};
    }
    if (name === "restore" && s.stage === "restoreError") {
        reset();
        void login(session, true);
        return {};
    }
    if (name === "login" && s.stage !== "ready") {
        if (["waiting", "qr", "confirm"].includes(s.stage)) return {};
        if (!["idle", "error", "restoreError"].includes(s.stage)) throw Error();
        savedSession.clear();
        reset();
        void login(session);
        return {};
    }
    if (s.stage !== "ready") throw Error();
    if (name === "getTemplate") return s.templates.read(b);
    if (name === "saveTemplate") return s.templates.save(b);
    if (name === "deleteTemplate") {
        s.templates.remove(b);
        return {};
    }
    if (name === "autoForward") {
        s.auto.configure(b.id, s.friends);
        return {};
    }
    if (name === "friends") {
        await loadFriends(s);
        return { friends: Array.from(s.friends, ([id, name]) => ({ id, name })) };
    }
    if (name === "forward") {
        const source = s.messages.find((m) => m.forwardId && m.forwardId === b.forwardId && !m.group);
        if (!source || !s.live || !s.friends?.has(b.id) || source.thread === b.id) throw Error("Invalid forward");
        const message = formatForward(source, s.name);
        if (message !== b.preview) throw Error("Forward preview changed");
        await deliver(s, b.id, message);
        return {};
    }
    if (name === "direct") {
        const { id, text } = b;
        const known = s.friends?.has(id) || s.messages.some((m) => !m.group && m.thread === id);
        if (!known || !s.live || typeof text !== "string" || !text.trim() || text.length > 4000) throw Error();
        const { message } = await s.api.sendMessage(text, id, ThreadType.User);
        if (!message?.msgId) throw Error();
        record(s, {
            threadId: id,
            type: ThreadType.User,
            isSelf: true,
            data: { msgId: message.msgId, content: text, ts: Date.now(), dName: s.friends?.get(id) },
        });
        return {};
    }
    if (name === "refresh") {
        await refresh(s);
        return {};
    }
    if (name === "reconnect" && !s.live) {
        s.api.listener.start();
        s.warning = "";
        return {};
    }
    if (name === "history" && s.groups.some((g) => g.id === b.id)) {
        const page = await s.api.getCloudMessage(b.id);
        page.groupMsgs.forEach((m) => record(s, m));
        return {};
    }
    if (name === "send" && !b.demo) {
        const draft = { ...b, images: b.images ?? (b.image ? [b.image] : []) };
        const groups = s.groups;
        const response = await send(s, draft);
        try {
            queue.archive(owner(s), draft, groups, response.results);
        } catch {
            s.warning = "Đã xử lý gửi nhưng không thể lưu lịch sử. Kiểm tra ổ đĩa.";
        }
        return response;
    }
    throw Error();
}

const assets = new Map([
    ["/", "index.html"],
    ...["style.css", "app.js", "icons.js", "recurrence.js", "forward.js", "dalat.svg"].map((f) => ["/" + f, f]),
]);
const types = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    );
    if (req.headers.host !== host) return res.writeHead(403).end();
    try {
        if (req.method === "GET" && assets.has(req.url)) {
            const file = assets.get(req.url);
            const content = await readFile(new URL(file, import.meta.url));
            return res
                .writeHead(200, { "Content-Type": types[file.split(".").pop()] + "; charset=utf-8" })
                .end(content);
        }
        if (
            req.method !== "POST" ||
            req.headers.origin !== origin ||
            req.headers["x-desk"] !== "1" ||
            !req.url.startsWith("/api/")
        )
            return res.writeHead(403).end();
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
            if ((size += chunk.length) > 71000000) return res.writeHead(413).end();
            chunks.push(chunk);
        }
        const result = await action(req.url.slice(5), JSON.parse(Buffer.concat(chunks).toString()));
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
    } catch {
        res.writeHead(400).end();
    }
}).listen(port, bindAddress, () => {
    queue = createQueue(dataDir);
    void login(session, true);
    setInterval(
        () =>
            queue.tick(owner(session), session).catch(() => {
                session.warning = "Không ghi được lịch gửi. Kiểm tra ổ đĩa.";
            }),
        500,
    );
    console.log("Zalo Desk  " + origin);
});
