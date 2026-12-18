/* global document, indexedDB, Image, FileReader */
import icons from "./icons.js";
import { formatForward } from "./forward.js";
import { normalizeRule, nextAt, intervalTimes } from "./recurrence.js";
const $ = (s) => document.querySelector(s);
const icon = (n) => '<svg aria-hidden="true" viewBox="0 0 24 24">' + icons[n] + "</svg>";
document.querySelectorAll("[data-icon]").forEach((e) => e.insertAdjacentHTML("afterbegin", icon(e.dataset.icon)));
const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const btn = (a, label, i = "", cl = "", id = "") =>
    '<button class="' +
    cl +
    '" data-action="' +
    a +
    '" data-id="' +
    esc(id) +
    '">' +
    (i ? icon(i) : "") +
    label +
    "</button>";
const input = $("textarea"),
    dialog = $("dialog");
const sample = [
    "Team Marketing",
    "Ban tổ chức",
    "Phòng Kinh doanh",
    "Team Design",
    "Cộng đồng Đà Lạt",
    "Phòng Nhân sự",
].map((name, i) => ({ name, id: "demo" + i, size: [24, 12, 38, 16, 85, 19][i] }));
const demoMessages = sample.map((g, i) => ({
    id: i,
    group: true,
    thread: g.id,
    name: ["Minh Anh", "Quốc Bảo", "Khánh Linh"][i % 3],
    time: Date.now() - i * 370000,
    text: [
        "Mình đã cập nhật lịch trình chuyến đi rồi nhé!",
        "Cả nhà kiểm tra lại danh sách giúp mình nha.",
        "Hẹn mọi người ở buổi họp chiều nay.",
    ][i % 3],
}));
const pages = {
    compose: "Soạn bản tin",
    personal: "Tin cá nhân",
    inbox: "Tin nhóm",
    groups: "Nhóm",
    library: "Mẫu bản tin",
    schedule: "Lịch gửi",
};
let state = {},
    real = false,
    groups = sample,
    messages = demoMessages,
    selected = new Set(["demo0", "demo1"]),
    page = "compose",
    modal = "",
    active = "",
    images = [],
    loading = false,
    stored = [],
    busy = false,
    timer,
    editing = "",
    editingVersion,
    offline = false;
function toast(text) {
    clearTimeout(timer);
    $("#toast").textContent = text;
    $("#toast").hidden = false;
    timer = setTimeout(() => ($("#toast").hidden = true), 4000);
}
function open(title, html, kind = "") {
    modal = kind;
    $("#modal").innerHTML = "<h2>" + esc(title) + btn("close", "Đóng", "x", "close push") + "</h2>" + html;
    if (!dialog.open) dialog.showModal();
}
function close() {
    forwarding = null;
    dialog.close();
    modal = "";
}
dialog.oncancel = (e) => {
    e.preventDefault();
    if (!busy) act("close");
};
const database = new Promise((resolve, reject) => {
    const req = indexedDB.open("zalo-desk", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("templates", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
});
async function templates(method = "getAll", value) {
    const db = await database;
    return new Promise((resolve, reject) => {
        const tx = db.transaction("templates", "readwrite");
        const table = tx.objectStore("templates");
        if (method !== "getAll") table[method](value);
        const req = table.getAll();
        tx.oncomplete = () => {
            stored = req.result;
            resolve();
        };
        tx.onabort = () => reject(tx.error);
    });
}
function avatar(g) {
    const initials = g.name
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0])
        .join("")
        .toUpperCase();
    return '<i class="c' + (Math.max(0, groups.indexOf(g)) % 6) + '">' + esc(initials) + "</i>";
}
const norm = (s) =>
    s
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replaceAll("đ", "d");
const matches = (g, q) => norm(g.name + " " + g.id).includes(norm(q.trim()));
const chosen = () => groups.filter((g) => selected.has(g.id));
const details = (g) =>
    '<div class="grow"><b>' +
    esc(g.name) +
    "</b><small>" +
    (g.size ? g.size + " thành viên · " : "") +
    esc(g.id) +
    "</small></div>";
function picks() {
    const list = chosen();
    $("#total").textContent = list.length;
    $('[data-action="clear"]').hidden = !list.length;
    $("#chosen").innerHTML = list.map((g) => btn("toggle", esc(g.name) + icon("x"), "", "chip", g.id)).join("");
    $("#choices").innerHTML =
        groups
            .filter((g) => matches(g, $("#find").value))
            .map((g) =>
                btn(
                    "toggle",
                    '<span class="box">' +
                        (selected.has(g.id) ? icon("check") : "") +
                        "</span>" +
                        avatar(g) +
                        details(g),
                    "",
                    "row " + (selected.has(g.id) ? "picked" : ""),
                    g.id,
                ),
            )
            .join("") || "<p>" + (state.loading ? "Đang tải nhóm…" : "Không tìm thấy nhóm.") + "</p>";
    $("#quantity").textContent = list.length + " nhóm";
    $("#review").innerHTML = icon("send") + (real ? "Xem lại và gửi" : "Gửi thử bản tin");
    enable();
}
function enable() {
    $("#review").disabled =
        busy ||
        loading ||
        !chosen().length ||
        (!input.value.trim() && !images.length) ||
        offline ||
        !state.key ||
        (real && (!state.live || state.busy));
    $("#review").innerHTML = later.checked
        ? icon("history") + (real ? "Xem lại lịch gửi" : "Lên lịch thử")
        : icon("send") + (real ? "Xem lại và gửi" : "Gửi thử bản tin");
}
function preview() {
    $("#length").textContent = input.value.length + " / 4000";
    $("#caption").textContent = input.value || (images.length ? "" : "Nội dung sẽ hiển thị ở đây");
    $(".time").innerHTML =
        new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }) +
        icon("check-check");
    enable();
}
const album = (t) => t.images ?? (t.image ? [t.image] : []);
const grid = (items) =>
    '<div class="album ' +
    (items.length > 1 ? "multi" : "") +
    '">' +
    items.map((img, i) => '<img alt="Ảnh ' + (i + 1) + '" src="' + esc(img.src) + '">').join("") +
    "</div>";
function attach(items) {
    images = items;
    $("#photos").innerHTML = grid(items);
    $(".bubble").classList.toggle("separate", items.length > 1);
    $("#attachment").innerHTML =
        items
            .map(
                (img, i) =>
                    '<div class="tile" draggable="true" data-pos="' +
                    i +
                    '"><img alt="Ảnh ' +
                    (i + 1) +
                    '" title="' +
                    esc(img.name || "Đà Lạt") +
                    '" src="' +
                    esc(img.src) +
                    '"><span>' +
                    (i + 1) +
                    "</span><div>" +
                    (i ? btn("left", "", "arrow-left", "", i) : "") +
                    btn("remove", "", "x", "", i) +
                    (i < items.length - 1 ? btn("right", "", "arrow-right", "", i) : "") +
                    "</div></div>",
            )
            .join("") +
        (items.length < 20 ? btn("add", "Thêm ảnh", "plus", "more") : "") +
        "<small>" +
        items.length +
        "/20 ảnh · JPG, PNG, WebP · Tối đa 5 MB/ảnh" +
        (items.length > 1 ? "<br>Kéo để đổi thứ tự. Zalo có thể chia ảnh thành nhiều album." : "") +
        "</small>";
    preview();
}
function move(from, to) {
    if (from < 0 || to < 0 || from >= images.length || to >= images.length) return;
    const next = images.slice();
    next.splice(to, 0, next.splice(from, 1)[0]);
    attach(next);
}
function use(t) {
    editing = t.id || "";
    editingVersion = t.version;
    input.value = t.text;
    attach(album(t));
}
input.oninput = preview;
$("#find").oninput = picks;
async function loadFiles(files) {
    if (!files.length || loading) return;
    if (files.length + images.length > 20) return toast("Mỗi bản tin tối đa 20 ảnh.");
    const previous = images;
    loading = true;
    enable();
    try {
        const additions = [];
        for (const f of files) {
            if (!["image/png", "image/jpeg", "image/webp"].includes(f.type) || f.size > 5242880) throw Error();
            const img = new Image();
            img.src = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(f);
            });
            await img.decode();
            if (Math.max(img.width, img.height) > 16384) throw Error();
            additions.push({ src: img.src, width: img.width, height: img.height, name: f.name });
        }
        if (previous === images) attach([...previous, ...additions]);
    } catch {
        toast("Không thể thêm ảnh. Chọn JPG, PNG hoặc WebP tối đa 5 MB mỗi ảnh.");
    } finally {
        loading = false;
        enable();
    }
}
$("#file").onchange = (e) => {
    loadFiles([...e.target.files]);
    e.target.value = "";
};
$("#attachment").ondragstart = (e) =>
    e.dataTransfer.setData("application/x-desk-index", e.target.closest(".tile").dataset.pos);
$("#compose").ondragover = (e) => e.preventDefault();
$("#compose").ondrop = (e) => {
    e.preventDefault();
    const pos = e.dataTransfer.getData("application/x-desk-index");
    const target = e.target.closest(".tile");
    if (pos !== "" && target) move(Number(pos), Number(target.dataset.pos));
    else loadFiles([...e.dataTransfer.files]);
};
async function payload(image) {
    if (image.src !== "/dalat.svg") return image;
    const img = new Image();
    img.src = image.src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 540;
    canvas.getContext("2d").drawImage(img, 0, 0);
    return { ...image, src: canvas.toDataURL() };
}
const vn = (ts) =>
    new Date(ts).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });
const asLocal = (ts) => new Date(ts + 7 * 3600000).toISOString().slice(0, 16);
const later = $("#later"),
    when = $("#when");
const frequency = $("#frequency");
const weekdays = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
$("#weekdays").innerHTML = [1, 2, 3, 4, 5, 6, 0]
    .map((d) => '<button data-action="weekday" data-id="' + d + '" aria-pressed="false">' + weekdays[d] + "</button>")
    .join("");
function addSlot(value = "") {
    $("#slots").insertAdjacentHTML(
        "beforeend",
        '<div class="slot"><input type="time" aria-label="Giờ gửi" value="' +
            value +
            '"><button data-action="deleteTime" aria-label="Xóa giờ">' +
            icon("x") +
            "</button></div>",
    );
}
function ruleDescription(rule) {
    const days = rule.mode === "daily" ? "Hằng ngày" : "Hằng tuần · " + rule.days.map((d) => weekdays[d]).join(", ");
    const date = (s) => s.split("-").reverse().join("/");
    return (
        days +
        " · " +
        rule.times.join(", ") +
        "<br>Từ " +
        date(rule.start) +
        (rule.end ? " đến hết " + date(rule.end) : " · Đến khi hủy")
    );
}
function getPlan() {
    if (!later.checked) return { at: null, rule: null };
    if (frequency.value === "once") return { at: Date.parse(when.value + ":00+07:00"), rule: null };
    const rule = normalizeRule({
        mode: frequency.value,
        start: $("#fromDate").value,
        end: $("#toDate").value,
        days: [...document.querySelectorAll('#weekdays [aria-pressed="true"]')].map((b) => Number(b.dataset.id)),
        times: [...document.querySelectorAll("#slots input")].map((i) => i.value),
    });
    const at = nextAt(rule, Date.now());
    if (at === null) throw Error("Không còn giờ gửi phù hợp. Hãy kiểm tra ngày kết thúc.");
    return { at, rule };
}
function showNext() {
    if (!later.checked || frequency.value === "once") return;
    const box = $("#upcoming");
    try {
        const { at, rule } = getPlan();
        box.textContent = "Lần tới · " + vn(at) + " · " + rule.times.length + " khung giờ";
        box.classList.remove("invalid");
    } catch (error) {
        box.textContent = error.message;
        box.classList.add("invalid");
    }
}
let update = null;
function resetPlan() {
    update = null;
    $("#editNotice").hidden = true;
    later.disabled = false;
    $("#interval").open = false;
    later.checked = false;
    frequency.value = "once";
    when.value = $("#fromDate").value = $("#toDate").value = "";
    $("#slots").replaceChildren();
    document.querySelectorAll("#weekdays button").forEach((b) => b.setAttribute("aria-pressed", "false"));
    later.onchange();
}
frequency.onchange = () => {
    when.hidden = frequency.value !== "once";
    $("#recurring").hidden = !when.hidden;
    $("#weekly").hidden = frequency.value !== "weekly";
    if (!$("#fromDate").value) $("#fromDate").value = asLocal(Date.now()).slice(0, 10);
    if (!$("#slots input")) addSlot("08:00");
    showNext();
};
$("#recurring").oninput = showNext;
function clock() {
    when.min = asLocal(Date.now() + 60000);
    $("#vnNow").textContent = "Giờ Việt Nam hiện tại · " + vn(Date.now());
    showNext();
}
later.onchange = () => {
    $("#datePanel").hidden = !later.checked;
    if (later.checked) {
        frequency.onchange();
        clock();
        if (!when.value || when.value < when.min) when.value = asLocal(Date.now() + 600000);
    }
    enable();
};
setInterval(clock, 15000);
const collapsedJobs = new Set(["cancelled"]);
function scheduleSections(jobs, renderJob) {
    const sections = {
        waiting: { label: "Chờ gửi", jobs: [] },
        review: { label: "Cần kiểm tra", jobs: [] },
        done: { label: real ? "Đã gửi" : "Đã mô phỏng", jobs: [] },
        cancelled: { label: "Đã hủy", jobs: [] },
    };
    const mapping = { waiting: "waiting", sending: "waiting", done: "done", demo: "done", cancelled: "cancelled" };
    for (const job of jobs) {
        sections[mapping[job.status] || "review"].jobs.push(job);
    }
    return Object.entries(sections)
        .map(([key, section]) => {
            const list = section.jobs;
            if (key === "review" && !list.length) return "";
            list.sort((a, b) => (key === "waiting" ? a.at - b.at : b.at - a.at));
            const content = list.map(renderJob).join("") || "<p>Chưa có bản tin trong mục này.</p>";
            return (
                '<details class="jobGroup" data-group="' +
                key +
                '" ' +
                (collapsedJobs.has(key) ? "" : "open") +
                ">" +
                "<summary>" +
                icon("chevron-right") +
                section.label +
                "<em>" +
                list.length +
                "</em></summary>" +
                content +
                "</details>"
            );
        })
        .join("");
}
function schedulePage() {
    const labels = {
        waiting: "Chờ gửi",
        sending: "Đang gửi",
        done: "Đã gửi",
        demo: "Đã mô phỏng",
        cancelled: "Đã hủy",
        missed: "Đã lỡ giờ",
        offline: "Không gửi · Mất kết nối hoặc sai tài khoản",
        changed: "Không gửi · Nhóm đã đổi hoặc chưa đồng bộ",
        uncertain: "Chưa xác nhận đủ · Kiểm tra trước khi gửi lại",
    };
    $("#other").innerHTML =
        "<article><h2>" +
        icon("history") +
        "Giờ Việt Nam · UTC+7</h2><p>" +
        (real
            ? "Giữ máy thức, máy chủ đang chạy và Zalo đã kết nối. Có thể đóng tab."
            : "Lịch thử chỉ mô phỏng, không gửi qua Zalo.") +
        "</p>" +
        scheduleSections(
            state.jobs || [],
            (j) =>
                '<div class="job"><div><b>' +
                (j.rule && j.status === "waiting" ? "Lần tới · " : "") +
                vn(j.at) +
                "</b><em>" +
                labels[j.status] +
                "</em></div>" +
                (j.rule ? '<div class="rule">' + ruleDescription(j.rule) + "</div>" : "") +
                (j.last && j.status === "waiting"
                    ? "<small>Lần trước · " + vn(j.last.at) + " · " + labels[j.last.status] + "</small>"
                    : "") +
                "<p>" +
                esc(j.excerpt) +
                (j.photos ? " · " + j.photos + " ảnh" : "") +
                "</p>" +
                j.targets
                    .map(
                        (g) =>
                            "<small>" +
                            esc(g.name) +
                            " · " +
                            esc(g.id) +
                            (j.results?.length
                                ? j.results.some((r) => r.id === g.id && r.ok)
                                    ? " · Đã gửi"
                                    : " · Chưa xác nhận"
                                : "") +
                            "</small>",
                    )
                    .join("") +
                '<div class="jobActions">' +
                (j.status === "sending"
                    ? ""
                    : btn(
                          "editJob",
                          j.status === "waiting" ? "Chỉnh sửa" : "Sửa và gửi lại",
                          "pencil-line",
                          "link",
                          j.id,
                      )) +
                (j.status === "waiting" ? btn("cancelJob", "Hủy lịch", "x", "outline", j.id) : "") +
                (["done", "demo", "cancelled"].includes(j.status)
                    ? btn("deleteSent", "Xóa", "trash-2", "outline remove", j.id)
                    : "") +
                "</div>" +
                "</div>",
        ) +
        "</article>";
    for (const details of document.querySelectorAll(".jobGroup")) {
        details.ontoggle = () => {
            if (!details.isConnected) return;
            if (details.open) collapsedJobs.delete(details.dataset.group);
            else collapsedJobs.add(details.dataset.group);
        };
    }
}
const availableTemplates = () => (real ? state.templates || [] : stored);
function library() {
    const items = availableTemplates();
    const local = real ? stored.filter((t) => !items.some((item) => item.localId === t.id)) : [];
    const imports = local.length
        ? "<h3>Mẫu cũ trên trình duyệt này</h3><p>Chọn mẫu để sao chép cả nội dung và ảnh lên tài khoản " +
          esc(state.account) +
          ".</p>" +
          local
              .map(
                  (t) =>
                      '<div class="entry"><div class="grow"><b>' +
                      esc(t.title) +
                      "</b><small>" +
                      album(t).length +
                      " ảnh</small></div>" +
                      btn("importTemplate", "Đồng bộ", "cloud-upload", "link", t.id) +
                      "</div>",
              )
              .join("")
        : "";
    if (!items.length) return imports || "<p>Chưa có mẫu nào. Chọn Lưu mẫu khi soạn bản tin để thêm mẫu.</p>";
    return (
        items
            .map(
                (t) =>
                    '<div class="entry">' +
                    (album(t).length ? '<img alt="" src="' + esc(album(t)[0].src) + '">' : icon("file-text")) +
                    '<div class="grow"><b>' +
                    esc(t.title) +
                    "</b><small>" +
                    (t.photos ? t.photos + " ảnh · " : "") +
                    esc(t.text || "Hình ảnh") +
                    "</small></div>" +
                    btn("use", "Dùng", "", "link", t.id) +
                    (t.id ? btn("delete", "", "trash-2", "remove", t.id) : "") +
                    "</div>",
            )
            .join("") + imports
    );
}
const thread = (m) => (m.group ? "g" : "u") + m.thread;
const openedAt = Date.now();
const unread = new Set();
function updateUnread() {
    if (page === "personal" && $("#conversation")?.offsetWidth) unread.delete(active);
    $('nav [data-page="personal"]').classList.toggle("has-new", unread.size > 0);
}
function sizeChat() {
    const viewport = globalThis.visualViewport;
    if (!viewport) return;
    const feed = $(".chat-open #feed");
    const follow = feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
    const style = document.documentElement.style;
    style.setProperty("--chat-height", viewport.height + "px");
    style.setProperty("--chat-top", viewport.offsetTop + "px");
    if (follow) feed.scrollTop = feed.scrollHeight;
}
globalThis.visualViewport?.addEventListener("resize", sizeChat);
globalThis.visualViewport?.addEventListener("scroll", sizeChat);
sizeChat();
const contacts = new Map(),
    replies = new Map(),
    sending = new Set();
let forwarding = null;
async function chooseFriend(source = null, automatic = false) {
    const request = { source, automatic };
    forwarding = request;
    const title = automatic ? "Chọn người nhận tự động" : source ? "Chọn một bạn để chuyển tiếp" : "Nhắn tin cá nhân";
    const key = state.key;
    open(title, "<p>Đang tải bạn bè…</p>", "friends");
    let friends;
    try {
        friends = real
            ? (await api("friends")).friends
            : [
                  { id: "sample1", name: "Minh Anh" },
                  { id: "sample2", name: "Quốc Bảo" },
              ];
    } catch {
        if (forwarding === request && modal === "friends")
            open("Bạn bè", "<p>Chưa tải được danh sách bạn bè. Hãy thử lại.</p>");
        return;
    }
    if (key !== state.key || modal !== "friends" || forwarding !== request) return;
    open(
        title,
        '<label class="search">' +
            icon("search") +
            '<input id="friendQuery" placeholder="Tìm tên hoặc ID bạn bè"></label><div id="friends"></div>',
        "friends",
    );
    const search = $("#friendQuery");
    function filter() {
        const list = friends.filter((f) => f.id !== source?.thread && matches(f, search.value)).slice(0, 100);
        $("#friends").innerHTML =
            list
                .map((f) =>
                    btn(
                        automatic ? "autoTo" : source ? "forwardTo" : "contact",
                        avatar(f) +
                            '<div class="grow"><b>' +
                            esc(f.name) +
                            "</b><small>" +
                            esc(f.id) +
                            "</small></div>",
                        "",
                        "row",
                        f.id,
                    ),
                )
                .join("") || "<p>Không tìm thấy bạn bè.</p>";
        for (const f of list) contacts.set("u" + f.id, f.name);
    }
    search.oninput = filter;
    filter();
    search.focus();
}
async function reply() {
    const target = active,
        key = state.key;
    const text = replies.get(target)?.trim();
    if (!target?.startsWith("u") || !text || sending.has(target)) return;
    if (real && (!state.live || offline || state.busy)) return toast("Zalo đang bận hoặc mất kết nối. Hãy thử lại.");
    sending.add(target);
    const box = $("#reply");
    box.disabled = true;
    $("#replySend").disabled = true;
    try {
        const id = target.slice(1);
        if (real) await api("direct", { id, text, key });
        else
            messages.push({
                thread: id,
                group: false,
                own: true,
                text,
                time: Date.now(),
                forwardId: crypto.randomUUID(),
            });
        if (state.key !== key) return;
        replies.delete(target);
        box.value = "";
        if (real) await poll();
        if (page === "personal") directory();
    } catch {
        toast("Chưa xác nhận được tin nhắn. Kiểm tra cuộc trò chuyện trước khi gửi lại.");
    } finally {
        sending.delete(target);
        if (page === "personal" && target === active && $("#reply")) {
            $("#reply").disabled = $("#replySend").disabled = false;
            $("#reply").value = replies.get(target) || "";
            if ($("#reply").offsetWidth) $("#reply").focus();
        }
    }
}
function conversations() {
    const list = new Map();
    for (const m of messages) {
        if (Boolean(m.group) !== (page === "inbox")) continue;
        const g = m.group && groups.find((x) => x.id === m.thread);
        const prev = list.get(thread(m));
        list.delete(thread(m));
        list.set(thread(m), {
            id: thread(m),
            name: g?.name || contacts.get(thread(m)) || (!m.group && !m.own ? m.name : prev?.name || m.thread),
            last: m.text,
            time: m.time,
        });
    }
    if (page === "personal" && contacts.has(active) && !list.has(active))
        list.set(active, { id: active, name: contacts.get(active), last: "Cá nhân" });
    return [...list.values()].reverse();
}
function directory() {
    const q = $("#query")?.value || "";
    if (page === "groups") {
        $("#directory").innerHTML =
            groups
                .filter((g) => matches(g, q))
                .map(
                    (g) =>
                        '<div class="entry">' +
                        avatar(g) +
                        details(g) +
                        btn("chat", "Tin nhắn", "message-circle", "link", g.id) +
                        btn("composeTo", "Soạn tin", "pencil-line", "outline", g.id) +
                        "</div>",
                )
                .join("") || "<p>Chưa có nhóm phù hợp.</p>";
    } else if (page === "inbox" || page === "personal") {
        const list = conversations();
        if (!active) active = list[0]?.id;
        updateUnread();
        $("#directory").innerHTML =
            list
                .filter((g) => matches(g, q))
                .map((g) =>
                    btn(
                        "thread",
                        avatar(g) +
                            '<div class="grow"><b>' +
                            esc(g.name) +
                            "</b><small>" +
                            esc(g.last) +
                            "</small></div>" +
                            (g.time
                                ? "<small>" +
                                  new Date(g.time).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) +
                                  "</small>"
                                : ""),
                        "",
                        "row " + (active === g.id ? "picked" : "") + (unread.has(g.id) ? " has-new" : ""),
                        g.id,
                    ),
                )
                .join("") ||
            (q
                ? "<p>Không tìm thấy cuộc trò chuyện.</p>"
                : page === "personal"
                  ? "<p>Tin nhắn cá nhân mới sẽ xuất hiện tại đây. Chọn Nhắn mới để bắt đầu.</p>"
                  : "<p>Chưa có tin nhắn nhóm.</p>");
        const g = groups.find((x) => "g" + x.id === active);
        const title = g?.name || list.find((x) => x.id === active)?.name || "Tin nhắn";
        const direct = active?.startsWith("u");
        const panel = $("#conversation");
        if (!$("#feed") || panel.dataset.thread !== active) {
            panel.dataset.thread = active || "";
            panel.innerHTML =
                "<h2>" +
                btn("backToThreads", "Quay lại", "arrow-left", "back-threads link") +
                '<span class="grow">' +
                esc(title) +
                (direct ? "<small>Cá nhân · " + esc(active.slice(1)) + "</small>" : "") +
                "</span>" +
                (g ? btn("composeTo", "Soạn tin", "send", "link push", g.id) : "") +
                '</h2><div id="feed"></div>' +
                (direct
                    ? '<div class="reply"><textarea id="reply" maxlength="4000" placeholder="Nhập tin nhắn…"></textarea><button id="replySend" class="primary" data-action="reply">' +
                      icon("send") +
                      (real ? "Gửi" : "Gửi thử") +
                      "</button></div><small>Enter để gửi · Shift + Enter để xuống dòng</small>"
                    : "");
            if (direct) {
                const box = $("#reply");
                box.value = replies.get(active) || "";
                box.disabled = $("#replySend").disabled = sending.has(active);
                box.oninput = () => replies.set(active, box.value);
                box.onkeydown = (e) => {
                    if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.isComposing &&
                        !globalThis.matchMedia("(pointer: coarse)").matches
                    ) {
                        e.preventDefault();
                        if (!e.repeat) void reply();
                    }
                };
            }
        }
        const feed = $("#feed");
        const follow = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
        const top = feed.scrollTop;
        feed.innerHTML =
            messages
                .filter((m) => thread(m) === active)
                .map(
                    (m) =>
                        '<div class="msg ' +
                        (m.own ? "mine" : "") +
                        '"><small>' +
                        esc(m.own ? "Bạn" : m.name) +
                        " · " +
                        new Date(m.time).toLocaleString("vi-VN") +
                        "</small>" +
                        esc(m.text) +
                        (direct && m.forwardId
                            ? btn("forward", "Chuyển tiếp", "arrow-right", "link forward", m.forwardId)
                            : "") +
                        "</div>",
                )
                .join("") || "<p>Chưa có tin nhắn.</p>";
        feed.scrollTop = follow ? feed.scrollHeight : top;
    }
}
function navigate(p, target = "") {
    page = p;
    active = target;
    const chat = p === "personal" || p === "inbox";
    $("h1").textContent = $("#section").textContent = pages[p];
    document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("current", b.dataset.page === p));
    $("#tools").innerHTML =
        p === "compose"
            ? btn("new", "Tạo mới", "plus", "link") + btn("save", "Lưu mẫu", "bookmark", "outline")
            : p === "personal"
              ? btn("friends", "Nhắn mới", "plus", "primary")
              : p === "groups" && real
                ? btn("refresh", "Đồng bộ", "refresh-cw", "outline")
                : btn("new", "Soạn mới", "plus", "primary");
    $("#compose").hidden = p !== "compose";
    $("#other").hidden = p === "compose";
    if (p === "compose") {
        picks();
        preview();
        return;
    }
    if (p === "schedule") return schedulePage();
    $("#other").innerHTML =
        p === "library"
            ? "<article>" +
              library() +
              (real
                  ? "<p>Mẫu đã lưu trên máy chủ cho " + esc(state.account) + ".</p>"
                  : "<p>Đăng nhập Zalo để đồng bộ mẫu giữa các trình duyệt.</p>") +
              "</article>"
            : '<div class="' +
              (chat ? "inbox" + (target ? " chat-open" : "") : "") +
              '"><article><label class="search">' +
              icon("search") +
              '<input id="query" placeholder="Tìm kiếm…"></label><div id="directory"></div></article>' +
              (chat ? '<article id="conversation"></article>' : "") +
              "</div>";
    if (p === "personal" && real) {
        $("#other").insertAdjacentHTML(
            "afterbegin",
            '<article class="auto-forward"><div class="grow"><b>Chuyển tiếp tự động</b><small id="autoStatus"></small></div>' +
                btn("autoChoose", "Chọn người nhận", "", "outline") +
                btn("autoOff", "Tắt", "", "link") +
                "</article>",
        );
        autoStatus();
    }
    if ($("#query")) $("#query").oninput = directory;
    directory();
}
async function api(name, body = {}) {
    // Keep each base64 upload below the proxy's request size limit.
    if (body.images?.length > 10) {
        const { uploadId } = await api("stagePhotos", { key: body.key, photos: body.images.slice(0, 10) });
        body = { ...body, uploadId, images: body.images.slice(10) };
    }
    const r = await fetch("/api/" + name, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Desk": "1" },
        body: JSON.stringify({ key: state.key, ...body }),
    });
    if (!r.ok) throw Error();
    return r.json();
}
function autoStatus() {
    const el = $("#autoStatus");
    if (!el) return;
    const config = state.autoForward || {};
    el.textContent = config.id
        ? (state.live ? "Đang bật" : "Mất kết nối") +
          " → " +
          config.name +
          " (" +
          config.id +
          ") · Đã gửi " +
          config.sent +
          " · Lỗi " +
          config.failed
        : config.checking
          ? "Đang kiểm tra người nhận đã lưu…"
          : config.unavailable
            ? "Không xác minh được người nhận đã lưu. Chọn lại hoặc tắt."
            : "Đang tắt";
    $('.auto-forward [data-action="autoOff"]').hidden = !config.id && !config.unavailable && !config.checking;
    $('.auto-forward [data-action="autoChoose"]').textContent = config.id ? "Đổi người nhận" : "Chọn người nhận";
}
function status() {
    autoStatus();
    const restoring = state.stage === "restoring";
    const failed = state.stage === "restoreError";
    $("#mode").textContent = restoring
        ? "Đang khôi phục…"
        : failed
          ? "Chưa kết nối"
          : real
            ? state.live
                ? "Đã kết nối"
                : "Chưa kết nối"
            : "Chế độ dùng thử";
    $("#mode").className = real && state.live ? "online" : "";
    $("#auth").innerHTML = real ? icon("log-out") + "Đăng xuất" : icon("qr-code") + "Đăng nhập Zalo";
    $("#auth").dataset.action = real ? "logout" : "login";
    $("#auth").disabled = busy || !state.key || offline || restoring;
    $("#profile").innerHTML =
        "<i>" +
        icon(real ? "monitor" : "smartphone") +
        "</i><div><b>" +
        esc(real ? state.account : "Tài khoản mẫu") +
        "</b><small>" +
        (real ? "Zalo cá nhân" : "Dữ liệu minh họa") +
        "</small></div>";
    $("#warning").hidden = !offline && !failed && !restoring && (!real || (!state.warning && state.live));
    $("#warning").innerHTML = offline
        ? "Không kết nối được máy chủ Zalo Desk."
        : restoring
          ? "Đang khôi phục phiên Zalo dùng chung trên máy chủ…"
          : failed
            ? "Chưa khôi phục được phiên Zalo. Kiểm tra mạng rồi thử lại. Nếu phiên hết hạn, chọn Đăng nhập Zalo để thay phiên đã lưu bằng mã QR mới." +
              btn("restore", "Thử lại", "refresh-cw", "link")
            : esc(state.warning || "Đang kết nối tin nhắn…") +
              (real && !state.live ? btn("reconnect", "Kết nối lại", "", "link") : "");
    enable();
}
function qr() {
    const body =
        state.stage === "qr" && state.qr
            ? '<img class="qr" alt="QR đăng nhập" src="data:image/png;base64,' +
              esc(state.qr) +
              '"><p>' +
              (state.count > 1
                  ? "Mã mới #" + state.count + " · Quét lại mã trên màn hình."
                  : "Mở Zalo trên điện thoại và quét mã này.") +
              "</p>"
            : state.stage === "confirm"
              ? "<p>Hãy xác nhận đăng nhập trên điện thoại.</p>"
              : state.stage === "error"
                ? "<p>Đăng nhập chưa thành công. Kiểm tra kết nối và thử lại.</p>" +
                  btn("login", "Lấy mã mới", "refresh-cw", "outline")
                : "<p>Đang lấy mã QR…</p>";
    open(
        "Đăng nhập Zalo",
        '<div class="center">' +
            body +
            "</div><p>Mã tự cập nhật. Không chia sẻ mã này. Đóng Zalo Web ở cửa sổ khác để nhận tin ổn định.</p><small>Thư viện không chính thức. Tài khoản có thể bị hạn chế hoặc khóa.</small>",
        "qr",
    );
}
let polling = false;
async function poll() {
    if (polling) return;
    polling = true;
    try {
        const next = await api("state", {
            revision: real ? state.revision : undefined,
            count: state.count,
            viewingQr: modal === "qr",
        });
        const changed = next.stage !== state.stage || next.count !== state.count || next.key !== state.key || offline;
        const switchUser = real !== (next.stage === "ready") || (real && next.key !== state.key);
        if (next.stage === "qr" && next.qr === undefined) next.qr = state.qr;
        const jobsChanged = JSON.stringify(next.jobs) !== JSON.stringify(state.jobs);
        const templatesChanged = JSON.stringify(next.templates) !== JSON.stringify(state.templates);
        state = next;
        offline = false;
        real = state.stage === "ready";
        if (page === "schedule" && jobsChanged) schedulePage();
        if (next.groups) {
            if (real && !switchUser) {
                const known = new Set(messages.map((m) => thread(m) + ":" + m.id));
                for (const m of next.messages) {
                    if (!m.group && !m.own && m.time >= openedAt && !known.has(thread(m) + ":" + m.id))
                        unread.add(thread(m));
                }
            }
            groups = next.groups;
            messages = next.messages;
        }
        if (switchUser) {
            if (real && editingVersion) use({ text: "" });
            editing = "";
            editingVersion = undefined;
            contacts.clear();
            unread.clear();
            replies.clear();
            resetPlan();
            if (!real) {
                groups = sample;
                messages = demoMessages;
                use({ text: "" });
            }
            selected.clear();
            active = "";
            $("#find").value = "";
            close();
            navigate(page);
        } else if (next.groups) {
            picks();
            directory();
        }
        updateUnread();
        if (templatesChanged) {
            if (page === "library") navigate(page);
            if (modal === "templates") open("Mẫu bản tin", library(), "templates");
        }
        if (!real && changed && modal === "qr") {
            if (["qr", "confirm", "waiting", "error"].includes(state.stage)) qr();
            else close();
        }
        status();
    } catch {
        offline = true;
        status();
        if (modal === "qr") open("Mất kết nối", "<p>Hãy kiểm tra máy chủ local.</p>", "qr");
    } finally {
        polling = false;
    }
}

let pending, deleteVersion;
async function act(a, id = "") {
    if (busy) return;
    switch (a) {
        case "close": {
            close();
            break;
        }
        case "restore":
            await api("restore");
            await poll();
            break;
        case "login":
            await api("login");
            if (!real) open("Đăng nhập Zalo", "<p>Đang lấy mã QR…</p>", "qr");
            await poll();
            if (!real && modal === "qr" && ["qr", "confirm", "waiting", "error"].includes(state.stage)) qr();
            break;
        case "logout":
            open(
                "Đăng xuất Zalo",
                "<p>Đăng xuất trên tất cả thiết bị và xóa phiên Zalo đã lưu trên máy chủ? Đóng trang nếu bạn chỉ muốn rời thiết bị này. Mẫu và lịch vẫn được giữ lại.</p>" +
                    btn("exit", "Đăng xuất tất cả", "log-out", "primary"),
            );
            break;
        case "exit":
            await api("logout");
            await poll();
            break;
        case "reconnect":
        case "refresh":
            await api(a);
            await poll();
            break;
        case "help":
            open(
                "Hướng dẫn sử dụng",
                "<p>1. Đăng nhập Zalo và quét lại nếu mã QR thay đổi.</p><p>2. Soạn bản tin hoặc dùng mẫu, đính kèm tối đa 20 ảnh và chọn nhóm nhận.</p><p>3. Kiểm tra nội dung và tên nhóm trước khi xác nhận. Chế độ dùng thử chỉ mô phỏng việc gửi.</p><p>Chỉ gửi cho nhóm đồng ý nhận tin. Đăng xuất khi dùng xong. Mẫu được lưu theo tài khoản Zalo trên máy chủ.</p>",
            );
            break;
        case "toggle":
            if (selected.has(id)) selected.delete(id);
            else selected.add(id);
            picks();
            break;
        case "clear":
            selected.clear();
            picks();
            break;
        case "weekday": {
            const day = $('#weekdays [data-id="' + id + '"]');
            day.setAttribute("aria-pressed", String(day.getAttribute("aria-pressed") !== "true"));
            showNext();
            break;
        }
        case "replaceTimes":
        case "appendTimes": {
            let times;
            try {
                times = intervalTimes($("#rangeStart").value, $("#rangeEnd").value, Number($("#stepMinutes").value));
            } catch (error) {
                return toast(error.message);
            }
            if (a === "appendTimes") {
                const existing = [...document.querySelectorAll("#slots input")].map((i) => i.value).filter(Boolean);
                times = [...new Set([...existing, ...times])].sort();
            }
            $("#slots").replaceChildren();
            times.forEach(addSlot);
            showNext();
            toast("Đã chọn " + times.length + " giờ gửi mỗi ngày áp dụng.");
            break;
        }
        case "editJob": {
            const key = state.key;
            const draft = await api("draft", { id });
            if (key !== state.key) return;
            const { job } = draft;
            resetPlan();
            use(draft);
            selected = new Set(draft.ids.filter((gid) => groups.some((g) => g.id === gid)));
            $("#find").value = "";
            if (job.status === "waiting") {
                update = { id, at: job.at, version: job.version };
                later.disabled = true;
            }
            const notice = $("#editNotice");
            notice.hidden = false;
            notice.textContent = update
                ? "Đang sửa lịch. Lịch cũ vẫn chạy đến khi bạn xác nhận cập nhật."
                : "Đang tạo bản tin mới từ lịch sử. Chọn giờ mới hoặc bỏ hẹn giờ để gửi ngay.";
            if (draft.partial) notice.textContent += " Lịch cũ chỉ còn đoạn trích. Kiểm tra nội dung và thêm lại ảnh.";
            if (selected.size !== draft.ids.length) notice.textContent += " Một số nhóm cũ chưa có trong danh sách.";
            later.checked = true;
            if (job.rule) {
                frequency.value = job.rule.mode;
                $("#fromDate").value = job.rule.start;
                $("#toDate").value = job.rule.end;
                job.rule.times.forEach(addSlot);
                for (const d of job.rule.days)
                    $('#weekdays [data-id="' + d + '"]').setAttribute("aria-pressed", "true");
            } else if (update) when.value = asLocal(job.at);
            later.onchange();
            navigate("compose");
            notice.scrollIntoView({ block: "start" });
            break;
        }
        case "addTime":
            addSlot();
            $("#slots .slot:last-child input").focus();
            showNext();
            break;
        case "deleteSent": {
            const job = state.jobs.find((item) => item.id === id);
            if (!job) return;
            open(
                job.status === "cancelled" ? "Xóa lịch đã hủy?" : "Xóa bản tin khỏi lịch sử?",
                "<b>" +
                    vn(job.at) +
                    " · " +
                    job.targets.length +
                    " nhóm</b><p>" +
                    esc(job.excerpt || "Bản tin hình ảnh") +
                    (job.status === "cancelled"
                        ? "</p><p>Lịch đã hủy này sẽ bị xóa vĩnh viễn khỏi lịch sử.</p>"
                        : "</p><p>Thao tác này xóa vĩnh viễn bản ghi và ảnh đính kèm trong Lịch gửi. Tin nhắn trong nhóm Zalo vẫn còn.</p>") +
                    btn("eraseSent", "Xác nhận xóa", "trash-2", "primary", id) +
                    btn("close", "Giữ lại", "", "link"),
            );
            break;
        }
        case "eraseSent":
            await api("deleteSent", { id });
            close();
            await poll();
            toast("Đã xóa bản tin khỏi lịch sử.");
            break;
        case "cancelJob":
            open(
                "Hủy lịch gửi?",
                "<p>Hủy tất cả các lần gửi còn lại của lịch này?</p>" +
                    btn("cancelNow", "Xác nhận hủy", "", "primary", id),
            );
            break;
        case "cancelNow":
            await api("cancel", { id });
            close();
            await poll();
            break;
        case "left":
        case "right":
            move(Number(id), Number(id) + (a === "left" ? -1 : 1));
            break;
        case "new":
            resetPlan();
            use({ text: "" });
            selected.clear();
            $("#find").value = "";
            navigate("compose");
            input.focus();
            break;
        case "add":
            $("#file").click();
            break;
        case "remove":
            attach(images.filter((_, i) => i !== Number(id)));
            break;
        case "emoji":
            open(
                "Biểu tượng cảm xúc",
                '<div class="emojis">' +
                    Array.from("😀🥳😍👍👏💙🎉🎈📢📌📍📅⏰✨🔥✅🌻🎁🚀💡")
                        .map((e) => btn("insert", e, "", "", e))
                        .join("") +
                    "</div>",
            );
            break;
        case "insert":
            close();
            if (input.value.length + id.length <= 4000)
                input.setRangeText(id, input.selectionStart, input.selectionEnd, "end");
            input.focus();
            preview();
            break;
        case "templates":
            open("Mẫu bản tin", library(), "templates");
            break;
        case "importTemplate": {
            const t = stored.find((t) => t.id === id);
            if (!real || !t) return;
            const key = state.key;
            const photos = await Promise.all(album(t).map(payload));
            await api("saveTemplate", { key, localId: id, title: t.title, text: t.text, images: photos });
            await poll();
            toast("Đã đồng bộ mẫu lên máy chủ.");
            break;
        }
        case "use": {
            const t = availableTemplates().find((t) => t.id === id);
            const key = state.key;
            const value = real ? await api("getTemplate", { id, version: t.version }) : t;
            if (key !== state.key) return;
            use(value);
            close();
            navigate("compose");
            break;
        }
        case "save":
            if (!images.length && !input.value.trim()) return toast("Nhập nội dung hoặc thêm ảnh trước khi lưu.");
            open(
                "Lưu mẫu bản tin",
                '<label>Tên mẫu<input id="name" maxlength="80" value="' +
                    esc(
                        availableTemplates().find((t) => t.id === editing)?.title ||
                            input.value.split("\n")[0].slice(0, 60),
                    ) +
                    '"></label><p>' +
                    (real
                        ? "Lưu mẫu và ảnh trên máy chủ cho " + esc(state.account) + "."
                        : "Chế độ dùng thử chỉ lưu trên trình duyệt này.") +
                    "</p>" +
                    btn("store", editing ? "Cập nhật mẫu" : "Lưu mẫu", "bookmark", "primary") +
                    (editing ? btn("copy", "Lưu bản sao", "", "link") : ""),
            );
            $("#name").focus();
            break;
        case "store":
        case "copy": {
            const title = $("#name").value.trim();
            if (!title) return $("#name").focus();
            const existing = a === "store" && editing ? editing : undefined;
            if (real) {
                const key = state.key;
                const saved = await api("saveTemplate", {
                    key,
                    id: existing,
                    version: editingVersion,
                    title,
                    text: input.value,
                    images: await Promise.all(images.map(payload)),
                });
                if (state.key !== key) return;
                editing = saved.id;
                editingVersion = saved.version;
                await poll();
            } else {
                const localId = existing || crypto.randomUUID();
                await templates("put", { id: localId, title, text: input.value, images });
                editing = localId;
            }
            close();
            toast("Đã lưu mẫu bản tin.");
            break;
        }
        case "delete":
            deleteVersion = availableTemplates().find((t) => t.id === id)?.version;
            open(
                "Xóa mẫu này?",
                (real
                    ? "<p>Mẫu và ảnh sẽ bị xóa trên máy chủ và mọi trình duyệt của tài khoản này.</p>"
                    : "<p>Xóa mẫu và ảnh khỏi trình duyệt này?</p>") +
                    btn("erase", "Xóa mẫu", "trash-2", "primary", id),
            );
            break;
        case "erase":
            if (real) {
                await api("deleteTemplate", { id, version: deleteVersion });
                await poll();
            } else await templates("delete", id);
            if (editing === id) editing = "";
            close();
            navigate("library");
            break;
        case "composeTo":
            resetPlan();
            selected = new Set([id]);
            $("#find").value = "";
            navigate("compose");
            break;
        case "friends":
            return chooseFriend();
        case "autoChoose":
            return chooseFriend(null, true);
        case "autoTo": {
            const name = contacts.get("u" + id);
            if (!real || !name || !forwarding?.automatic || modal !== "friends") return;
            forwarding.recipient = { id, name };
            open(
                "Bật chuyển tiếp tự động?",
                "<p>Máy chủ sẽ gửi tất cả tin nhắn văn bản cá nhân mới đến <b>" +
                    esc(name) +
                    "</b> (ID " +
                    esc(id) +
                    "), kèm tên người gửi và giờ Việt Nam.</p><p>Tin có thể chứa thông tin riêng tư. Bỏ qua tin nhóm, tin bạn gửi và tin từ người nhận này. Cài đặt vẫn có hiệu lực khi đóng trình duyệt và khi đăng nhập lại tài khoản này.</p>" +
                    btn("autoOn", "Bật chuyển tiếp", "", "primary wide") +
                    btn("close", "Hủy", "", "link"),
                "auto",
            );
            break;
        }
        case "autoOn":
        case "autoOff": {
            if (!real || (a === "autoOn" && (modal !== "auto" || !forwarding?.recipient))) return;
            const key = state.key;
            const target = a === "autoOn" ? forwarding.recipient.id : null;
            busy = true;
            try {
                await api("autoForward", { id: target, key });
                if (key !== state.key) return;
                close();
                toast(target ? "Đã bật chuyển tiếp tự động" : "Đã tắt chuyển tiếp tự động");
                await poll();
            } catch {
                close();
                toast("Chưa xác nhận được thay đổi. Hãy kiểm tra lại trạng thái.");
            } finally {
                busy = false;
            }
            break;
        }
        case "forward": {
            const source = messages.find((m) => m.forwardId === id && !m.group && thread(m) === active);
            if (!source) return toast("Tin nhắn này đã hết hạn trong hộp thư.");
            return chooseFriend(source);
        }
        case "forwardTo": {
            const name = contacts.get("u" + id);
            if (!name || !forwarding?.source || modal !== "friends") return;
            forwarding.recipient = { id, name };
            forwarding.preview = formatForward(forwarding.source, real ? state.account : "Tài khoản mẫu");
            open(
                "Chuyển tiếp tin nhắn",
                "<p>Đến <b>" +
                    esc(name) +
                    "</b> · " +
                    esc(id) +
                    '</p><div class="copy">' +
                    esc(forwarding.preview) +
                    "</div>" +
                    btn("confirmForward", real ? "Chuyển tiếp" : "Chuyển tiếp thử", "send", "primary wide") +
                    btn("close", "Hủy", "", "link"),
                "forward",
            );
            break;
        }
        case "confirmForward": {
            if (modal !== "forward" || !forwarding?.recipient) return;
            const { source, recipient, preview } = forwarding;
            const key = state.key;
            busy = true;
            open("Đang chuyển tiếp…", "<p>" + esc(recipient.name) + "</p>", "busy");
            try {
                if (real) await api("forward", { id: recipient.id, forwardId: source.forwardId, preview, key });
                else
                    messages.push({
                        thread: recipient.id,
                        group: false,
                        own: true,
                        time: Date.now(),
                        text: preview,
                        forwardId: crypto.randomUUID(),
                    });
                if (key !== state.key) return;
                close();
                toast((real ? "Đã chuyển tiếp đến " : "Đã mô phỏng chuyển tiếp đến ") + recipient.name);
                if (real) await poll();
                else directory();
            } catch {
                if (key === state.key)
                    open(
                        "Chưa xác nhận được kết quả",
                        "<p>Kiểm tra cuộc trò chuyện với " + esc(recipient.name) + " trước khi chuyển tiếp lại.</p>",
                    );
            } finally {
                busy = false;
                status();
            }
            break;
        }
        case "contact":
            if (!contacts.has("u" + id)) return;
            close();
            navigate("personal", "u" + id);
            $("#reply").focus();
            break;
        case "reply":
            return reply();
        case "backToThreads":
            $(".inbox").classList.remove("chat-open");
            break;
        case "thread":
        case "chat":
            if (a === "chat") navigate("inbox", "g" + id);
            else {
                active = id;
                $(".inbox").classList.add("chat-open");
                directory();
                $("#feed").scrollTop = $("#feed").scrollHeight;
            }
            if (real && groups.some((g) => "g" + g.id === active)) {
                try {
                    await api("history", { id: active.slice(1) });
                    await poll();
                } catch {
                    toast("Không tải được lịch sử nhóm. Vẫn hiển thị tin đã nhận.");
                }
            }
            break;
        case "review": {
            if ($("#review").disabled) return;
            let plan;
            try {
                plan = getPlan();
            } catch (error) {
                return toast(error.message);
            }
            const { at, rule } = plan;
            if (later.checked && !(at > Date.now())) return toast("Chọn thời gian trong tương lai theo giờ Việt Nam.");
            pending = {
                update,
                key: state.key,
                real,
                list: chosen(),
                text: input.value,
                at,
                rule,
                images: await Promise.all(images.map(payload)),
            };
            open(
                update
                    ? "Xác nhận cập nhật lịch"
                    : at
                      ? "Xác nhận lịch gửi"
                      : real
                        ? "Xác nhận gửi bản tin"
                        : "Xem trước gửi thử",
                "<p>" +
                    (real ? "Tài khoản gửi · " + esc(state.account) : "Dữ liệu mẫu · Không gửi tin nhắn thật.") +
                    "</p>" +
                    (at
                        ? "<b>" +
                          vn(at) +
                          " · Giờ Việt Nam (UTC+7)</b>" +
                          (rule ? '<div class="rule">' + ruleDescription(rule) + "</div>" : "<p>Gửi một lần.</p>") +
                          "<p>Lịch và ảnh lưu trên máy. Giữ máy thức, máy chủ chạy và đúng tài khoản Zalo kết nối khi đến giờ. Không tự gửi bù.</p>"
                        : "") +
                    (images.length > 1 && pending.text ? "<p>Gửi văn bản trước, sau đó là album.</p>" : "") +
                    grid(pending.images) +
                    '<div class="copy">' +
                    esc(pending.text) +
                    "</div>" +
                    pending.list.map((g) => '<div class="entry">' + avatar(g) + details(g) + "</div>").join("") +
                    btn(
                        "confirm",
                        (update
                            ? "Cập nhật lịch cho "
                            : at
                              ? real
                                  ? "Hẹn gửi đến "
                                  : "Hẹn gửi thử đến "
                              : real
                                ? "Gửi đến "
                                : "Mô phỏng gửi đến ") +
                            pending.list.length +
                            " nhóm",
                        "send",
                        "primary wide",
                    ),
                "review",
            );
            break;
        }
        case "confirm": {
            if (modal !== "review" || real !== pending.real || pending.key !== state.key) return close();
            const { list, text, images: photos, key, at } = pending;
            if (at && at <= Date.now()) return open("Đã quá giờ", "<p>Hãy chọn giờ gửi mới.</p>");
            busy = true;
            status();
            open("Đang xử lý…", "<p>Vui lòng đợi kết quả từng nhóm.</p>", "busy");
            try {
                let results;
                const draft = { ids: list.map((g) => g.id), text, images: photos, key };
                if (at) {
                    await api("schedule", {
                        ...draft,
                        at,
                        update: pending.update,
                        rule: pending.rule,
                        demo: !real,
                        targets: list,
                    });
                    selected.clear();
                    resetPlan();
                    close();
                    collapsedJobs.delete("waiting");
                    navigate("schedule");
                    await poll();
                    toast("Đã lưu lịch · " + vn(at));
                    return;
                }
                ({ results } = await api("send", { ...draft, demo: !real, targets: list }));
                if (!real) {
                    list.forEach((g) =>
                        messages.push({
                            thread: g.id,
                            group: true,
                            own: true,
                            time: Date.now(),
                            text: text || "[Hình ảnh]",
                        }),
                    );
                }
                if (state.key !== key) return;
                const ok = new Set(results.filter((r) => r.ok).map((r) => r.id));
                for (const id of ok) selected.delete(id);
                picks();
                open(
                    real ? "Kết quả gửi" : "Đã mô phỏng gửi tin",
                    list
                        .map(
                            (g) =>
                                "<p>" +
                                esc(g.name) +
                                " · " +
                                (ok.has(g.id)
                                    ? real
                                        ? "Đã gửi"
                                        : "Gửi thử thành công"
                                    : "Chưa xác nhận. Kiểm tra nhóm trước khi gửi lại.") +
                                "</p>",
                        )
                        .join("") + btn("close", "Hoàn tất", "check", "primary"),
                );
            } catch {
                open(
                    at ? "Chưa xác nhận được lịch" : "Chưa xác nhận được kết quả",
                    at
                        ? "<p>Kiểm tra mục Lịch gửi. Nếu lịch đã thay đổi hoặc vừa chạy, hãy mở lại bản mới nhất để chỉnh sửa.</p>"
                        : "<p>Kiểm tra tin nhắn từng nhóm trước khi gửi lại để tránh trùng.</p>",
                );
            } finally {
                busy = false;
                pending = null;
                status();
            }
        }
    }
}
document.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b || busy) return;
    if (b.dataset.action === "deleteTime") {
        if ($("#slots").childElementCount === 1) return toast("Cần ít nhất một giờ gửi.");
        b.closest(".slot").remove();
        showNext();
        return;
    }
    if (b.dataset.page) navigate(b.dataset.page);
    if (b.dataset.action) {
        const templateAction = ["store", "copy", "erase", "importTemplate", "use"].includes(b.dataset.action);
        if (templateAction) b.disabled = true;
        act(b.dataset.action, b.dataset.id)
            .catch(() => {
                if (templateAction && real) {
                    const message =
                        "Chưa đồng bộ được. Kiểm tra kết nối và mở lại phiên bản mới nhất của mẫu. Bạn cũng có thể lưu bản sao.";
                    if (dialog.open) {
                        if (!$("#templateError"))
                            $("#modal").insertAdjacentHTML("beforeend", '<p id="templateError" role="alert"></p>');
                        $("#templateError").textContent = message;
                    } else toast(message);
                } else toast("Thao tác chưa thành công. Kiểm tra kết nối hoặc dung lượng bộ nhớ.");
            })
            .finally(() => {
                if (templateAction) b.disabled = false;
            });
    }
};
use({ text: "" });
navigate(page);
status();
templates()
    .then(() => {
        if (page === "library") navigate(page);
        if (modal === "templates") open("Mẫu bản tin", library(), "templates");
    })
    .catch(() => toast("Không truy cập được bộ nhớ mẫu trong trình duyệt."));
async function watch() {
    await poll();
    setTimeout(watch, modal === "qr" ? 550 : 1800);
}
watch();
