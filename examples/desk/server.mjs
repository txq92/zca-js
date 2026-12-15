import { createQueue, send } from "./schedule.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Zalo, ThreadType, LoginQRCallbackEventType as Event } from "zca-js";

const host = "127.0.0.1:" + (process.env.PORT || 3210);
const origin = "http://" + host;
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

async function login(s) {
    s.stage = "waiting";
    try {
        const api = await new Zalo({ selfListen: true, logging: false }).loginQR({}, ({ type, data, actions }) => {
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
                    s.stage = "waiting";
                    return actions.retry();
                case Event.QRCodeScanned:
                    s.stage = "confirm";
                    break;
                case Event.QRCodeDeclined:
                    return actions.abort();
            }
        });
        if (s !== session) return;
        s.api = api;
        s.abort = null;
        s.name = "Zalo " + api.getOwnId();
        api.fetchAccountInfo()
            .then(({ profile }) => {
                s.name = profile.displayName || profile.zaloName || s.name;
            })
            .catch(() => {});
        const l = api.listener;
        l.on("message", (m) => record(s, m));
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
        s.stage = "ready";
        await refresh(s);
    } catch {
        s.qr = null;
        s.stage = "error";
        s.api?.listener.stop();
        s.api = null;
    }
}

let queue;
const owner = (s) => (s.stage === "ready" ? "zalo:" + s.api.getOwnId() : "demo");
async function action(name, b) {
    const s = session;
    if (name === "state") {
        const { key, stage, qr, count, name: account, revision, warning, loading, live, busy } = s;
        const changed = stage === "ready" && (b.key !== key || revision !== b.revision);
        return {
            key,
            stage,
            qr: b.key === key && b.count === count ? undefined : qr,
            count,
            account,
            revision,
            warning,
            loading,
            live,
            busy,
            jobs: queue.list(owner(s)),
            ...(changed ? { groups: s.groups, messages: s.messages } : {}),
        };
    }
    if (b.key !== s.key || s.busy) throw Error();
    if (name === "cancel") {
        queue.cancel(owner(s), b.id);
        return {};
    }
    if (name === "schedule") {
        if (s.stage === "ready" && b.demo === false) return queue.add(owner(s), b, s.groups);
        if (s.stage === "idle" && b.demo === true && Array.isArray(b.targets)) return queue.add("demo", b, b.targets);
        throw Error();
    }
    if (name === "logout") {
        reset();
        return {};
    }
    if (name === "login" && s.stage !== "ready") {
        reset();
        void login(session);
        return {};
    }
    if (s.stage !== "ready") throw Error();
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
    if (name === "send") return send(s, { ...b, images: b.images ?? (b.image ? [b.image] : []) });
    throw Error();
}

const assets = new Map([
    ["/", "index.html"],
    ...["style.css", "app.js", "icons.js", "recurrence.js", "dalat.svg"].map((f) => ["/" + f, f]),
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
}).listen(Number(host.split(":")[1]), "127.0.0.1", () => {
    queue = createQueue(".dev/desk-" + host.split(":")[1]);
    setInterval(
        () =>
            queue.tick(owner(session), session).catch(() => {
                session.warning = "Không ghi được lịch gửi. Kiểm tra ổ đĩa.";
            }),
        500,
    );
    console.log("Zalo Desk  " + origin);
});
