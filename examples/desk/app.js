/* global document, indexedDB, Image, FileReader */
import icons from "./icons.js";
import { normalizeRule, nextAt } from "./recurrence.js";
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
const presets = [
    {
        title: "Team building Đà Lạt",
        text: "🎈 TEAM BUILDING ĐÀ LẠT\n\nChào cả nhà! Chuyến đi Đà Lạt sắp tới rồi. Mọi người nhớ có mặt đúng giờ nhé!\n\n⏰ 06:00 sáng thứ Bảy\n📍 Tập trung tại văn phòng",
        image: { src: "/dalat.svg", width: 1000, height: 540 },
    },
    {
        title: "Nhắc lịch họp",
        text: "📅 Nhắc lịch họp\n\nMời cả nhóm tham gia buổi họp lúc 9 giờ sáng mai tại phòng họp chính. Hẹn gặp mọi người!",
    },
    {
        title: "Lời cảm ơn",
        text: "Cảm ơn mọi người đã tham gia và đóng góp ý kiến! Hẹn gặp lại cả nhà trong sự kiện tiếp theo. 💙",
    },
];
const pages = {
    compose: "Soạn bản tin",
    inbox: "Tin nhắn",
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
        (items.length < 10 ? btn("add", "Thêm ảnh", "plus", "more") : "") +
        "<small>" +
        items.length +
        "/10 ảnh · JPG, PNG, WebP · Tối đa 5 MB/ảnh" +
        (items.length > 1 ? "<br>Kéo để đổi thứ tự. Zalo gửi chữ trước, album sau." : "") +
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
    input.value = t.text;
    attach(album(t));
}
input.oninput = preview;
$("#find").oninput = picks;
async function loadFiles(files) {
    if (!files.length || loading) return;
    if (files.length + images.length > 10) return toast("Mỗi bản tin tối đa 10 ảnh.");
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
function resetPlan() {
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
        ((state.jobs || [])
            .map(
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
                    (j.status === "waiting" ? btn("cancelJob", "Hủy lịch", "x", "outline", j.id) : "") +
                    "</div>",
            )
            .join("") || "<p>Chưa có lịch. Chọn Hẹn giờ gửi khi soạn bản tin.</p>") +
        "</article>";
}
function library() {
    return [...stored, ...presets]
        .map(
            (t, i) =>
                '<div class="entry">' +
                (album(t).length ? '<img alt="" src="' + esc(album(t)[0].src) + '">' : icon("file-text")) +
                '<div class="grow"><b>' +
                esc(t.title) +
                "</b><small>" +
                esc(t.text || "Hình ảnh") +
                "</small></div>" +
                btn("use", "Dùng", "", "link", i) +
                (t.id ? btn("delete", "", "trash-2", "remove", t.id) : "") +
                "</div>",
        )
        .join("");
}
const thread = (m) => (m.group ? "g" : "u") + m.thread;
function conversations() {
    const list = new Map();
    for (const m of messages) {
        const g = m.group && groups.find((x) => x.id === m.thread);
        const prev = list.get(thread(m));
        list.set(thread(m), {
            id: thread(m),
            name: g?.name || (!m.group && !m.own ? m.name : prev?.name || m.thread),
            last: m.text,
        });
    }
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
    } else if (page === "inbox") {
        const list = conversations();
        if (!active) active = list[0]?.id;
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
                            "</small></div>",
                        "",
                        "row " + (active === g.id ? "picked" : ""),
                        g.id,
                    ),
                )
                .join("") || "<p>Chưa có cuộc trò chuyện.</p>";
        const g = groups.find((x) => "g" + x.id === active);
        const title = g?.name || list.find((x) => x.id === active)?.name || "Tin nhắn";
        $("#conversation").innerHTML =
            "<h2>" +
            esc(title) +
            (g ? btn("composeTo", "Soạn tin", "send", "link push", g.id) : "") +
            '</h2><div id="feed">' +
            (messages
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
                        "</div>",
                )
                .join("") || "<p>Chưa có tin nhắn.</p>") +
            "</div>";
        $("#feed").scrollTop = $("#feed").scrollHeight;
    }
}
function navigate(p) {
    page = p;
    $("h1").textContent = $("#section").textContent = pages[p];
    document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("current", b.dataset.page === p));
    $("#tools").innerHTML =
        p === "compose"
            ? btn("new", "Tạo mới", "plus", "link") + btn("save", "Lưu mẫu", "bookmark", "outline")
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
              "<p>Mẫu tự lưu nằm trong trình duyệt này và dùng chung cho các tài khoản trên máy.</p></article>"
            : '<div class="' +
              (p === "inbox" ? "inbox" : "") +
              '"><article><label class="search">' +
              icon("search") +
              '<input id="query" placeholder="Tìm kiếm…"></label><div id="directory"></div></article>' +
              (p === "inbox" ? '<article id="conversation"></article>' : "") +
              "</div>";
    if ($("#query")) $("#query").oninput = directory;
    directory();
}
async function api(name, body = {}) {
    const r = await fetch("/api/" + name, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Desk": "1" },
        body: JSON.stringify({ key: state.key, ...body }),
    });
    if (!r.ok) throw Error();
    return r.json();
}
function status() {
    $("#mode").textContent = real ? (state.live ? "Đã kết nối" : "Chưa kết nối") : "Chế độ dùng thử";
    $("#mode").className = real && state.live ? "online" : "";
    $("#auth").innerHTML = real ? icon("log-out") + "Đăng xuất" : icon("qr-code") + "Đăng nhập Zalo";
    $("#auth").dataset.action = real ? "logout" : "login";
    $("#auth").disabled = busy || !state.key || offline;
    $("#profile").innerHTML =
        "<i>" +
        icon(real ? "monitor" : "smartphone") +
        "</i><div><b>" +
        esc(real ? state.account : "Tài khoản mẫu") +
        "</b><small>" +
        (real ? "Zalo cá nhân" : "Dữ liệu minh họa") +
        "</small></div>";
    $("#warning").hidden = !offline && (!real || (!state.warning && state.live));
    $("#warning").innerHTML = offline
        ? "Không kết nối được máy chủ local."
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
        const next = await api("state", { revision: real ? state.revision : undefined, count: state.count });
        const changed = next.stage !== state.stage || next.count !== state.count || next.key !== state.key || offline;
        const switchUser = real !== (next.stage === "ready") || (real && next.key !== state.key);
        if (next.stage === "qr" && next.qr === undefined) next.qr = state.qr;
        const jobsChanged = JSON.stringify(next.jobs) !== JSON.stringify(state.jobs);
        state = next;
        if (page === "schedule" && jobsChanged) schedulePage();
        offline = false;
        real = state.stage === "ready";
        if (next.groups) {
            groups = next.groups;
            messages = next.messages;
        }
        if (switchUser) {
            if (!real) {
                groups = sample;
                messages = demoMessages;
                use(presets[0]);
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
        if (!real && changed && (modal === "qr" || ["qr", "confirm", "waiting"].includes(state.stage))) qr();
        status();
    } catch {
        offline = true;
        status();
        if (modal === "qr") open("Mất kết nối", "<p>Hãy kiểm tra máy chủ local.</p>", "qr");
    } finally {
        polling = false;
    }
}

let pending;
async function act(a, id = "") {
    if (busy) return;
    switch (a) {
        case "close": {
            const cancel = modal === "qr" && !real;
            close();
            if (cancel) await api("logout");
            break;
        }
        case "login":
            await api("login");
            await poll();
            break;
        case "logout":
            open(
                "Đăng xuất Zalo",
                "<p>Ngắt kết nối và xóa tin nhắn trong bộ nhớ? Mẫu và lịch đã lưu vẫn còn. Lịch chờ sẽ chạy nếu bạn đăng nhập lại đúng tài khoản trước giờ gửi.</p>" +
                    btn("exit", "Đăng xuất", "log-out", "primary"),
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
                "<p>1. Đăng nhập Zalo và quét lại nếu mã QR thay đổi.</p><p>2. Soạn bản tin hoặc dùng mẫu, đính kèm tối đa 10 ảnh và chọn nhóm nhận.</p><p>3. Kiểm tra nội dung và tên nhóm trước khi xác nhận. Chế độ dùng thử chỉ mô phỏng việc gửi.</p><p>Chỉ gửi cho nhóm đồng ý nhận tin. Đăng xuất khi dùng xong. Mẫu đã lưu dùng chung trong trình duyệt này.</p>",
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
        case "addTime":
            addSlot();
            $("#slots .slot:last-child input").focus();
            showNext();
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
        case "use":
            use([...stored, ...presets][Number(id)]);
            close();
            navigate("compose");
            break;
        case "save":
            if (!images.length && !input.value.trim()) return toast("Nhập nội dung hoặc thêm ảnh trước khi lưu.");
            open(
                "Lưu mẫu bản tin",
                '<label>Tên mẫu<input id="name" maxlength="80" value="' +
                    esc(stored.find((t) => t.id === editing)?.title || input.value.split("\n")[0].slice(0, 60)) +
                    '"></label><p>Mẫu và ảnh được lưu trong trình duyệt này, dùng chung cho các tài khoản.</p>' +
                    btn("store", editing ? "Cập nhật mẫu" : "Lưu mẫu", "bookmark", "primary") +
                    (editing ? btn("copy", "Lưu bản sao", "", "link") : ""),
            );
            $("#name").focus();
            break;
        case "store":
        case "copy": {
            const title = $("#name").value.trim();
            if (!title) return $("#name").focus();
            const key = a === "store" && editing ? editing : crypto.randomUUID();
            await templates("put", { id: key, title, text: input.value, images });
            editing = key;
            close();
            toast("Đã lưu mẫu bản tin.");
            break;
        }
        case "delete":
            open(
                "Xóa mẫu này?",
                "<p>Ảnh và nội dung của mẫu sẽ được xóa khỏi trình duyệt.</p>" +
                    btn("erase", "Xóa mẫu", "trash-2", "primary", id),
            );
            break;
        case "erase":
            await templates("delete", id);
            if (editing === id) editing = "";
            close();
            navigate("library");
            break;
        case "composeTo":
            selected = new Set([id]);
            $("#find").value = "";
            navigate("compose");
            break;
        case "thread":
        case "chat":
            active = a === "chat" ? "g" + id : id;
            navigate("inbox");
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
                key: state.key,
                real,
                list: chosen(),
                text: input.value,
                at,
                rule,
                images: await Promise.all(images.map(payload)),
            };
            open(
                at ? "Xác nhận lịch gửi" : real ? "Xác nhận gửi bản tin" : "Xem trước gửi thử",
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
                        (at ? (real ? "Hẹn gửi đến " : "Hẹn gửi thử đến ") : real ? "Gửi đến " : "Mô phỏng gửi đến ") +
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
                    await api("schedule", { ...draft, at, rule: pending.rule, demo: !real, targets: list });
                    selected.clear();
                    resetPlan();
                    close();
                    navigate("schedule");
                    await poll();
                    toast("Đã lưu lịch · " + vn(at));
                    return;
                }
                if (real) ({ results } = await api("send", draft));
                else {
                    results = list.map((g) => ({ id: g.id, ok: true }));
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
                        ? "<p>Kiểm tra mục Lịch gửi trước khi tạo lại.</p>"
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
    if (b.dataset.action)
        act(b.dataset.action, b.dataset.id).catch(() =>
            toast("Thao tác chưa thành công. Kiểm tra kết nối hoặc dung lượng bộ nhớ."),
        );
};
use(presets[0]);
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
