import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createInterface } from "node:readline/promises";
import { LoginQRCallbackEventType as Event, ThreadType, Zalo } from "zca-js";

const page = `<!doctype html><html lang="vi"><meta charset="utf-8">
<title>Đăng nhập Zalo</title>
<style>body{font:18px system-ui;text-align:center;margin:8vh auto;color:#173457}
img{width:min(360px,85vw,55vh);image-rendering:pixelated}</style>
<h1>Đăng nhập Zalo</h1><p>Đang lấy mã…</p><img hidden alt="QR đăng nhập">
<script>
const stream = new EventSource("events");
const qr = document.querySelector("img");
const statusLine = document.querySelector("p");
stream.onmessage = ({data}) => {
    const {text,image} = JSON.parse(data);
    statusLine.textContent = text;
    qr.hidden = !image;
    if (image) qr.src = "data:image/png;base64," + image;
    else qr.removeAttribute("src");
};
stream.onerror = () => {
    stream.close();
    qr.hidden = true;
    qr.removeAttribute("src");
    statusLine.textContent = "Phiên QR đã kết thúc. Quay lại PowerShell để xem kết quả.";
};
</script></html>`;

async function login() {
    const path = "/" + randomUUID() + "/";
    const clients = new Set();
    let latest = "";
    function show(text, image) {
        console.log(text);
        latest = "data: " + JSON.stringify({ text, image }) + "\n\n";
        for (const client of clients) client.write(latest);
    }
    const server = createServer((req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("X-Frame-Options", "DENY");
        if (req.headers.host !== host) return res.writeHead(403).end();
        if (req.url === path) return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page);
        if (req.url !== path + "events") return res.writeHead(404).end();
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        clients.add(res);
        res.on("close", () => clients.delete(res));
        res.write(latest);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const host = "127.0.0.1:" + server.address().port;
    const url = "http://" + host + path;
    console.log("Mở trên máy tính:", url);
    if (process.platform === "win32") execFile("explorer.exe", [url], { windowsHide: true }, () => {});
    let count = 0;
    try {
        return await new Zalo().loginQR({}, ({ type, data, actions }) => {
            switch (type) {
                case Event.QRCodeGenerated:
                    if (!data.image) {
                        show("Zalo không trả về ảnh QR mới.");
                        return actions.abort();
                    }
                    show(++count === 1 ? "Dùng Zalo trên điện thoại quét mã này." :
                        "Mã mới #" + count + " — hãy quét lại mã bên dưới.", data.image);
                    break;
                case Event.QRCodeExpired:
                    show("Mã hết hạn. Đang lấy mã mới…");
                    return actions.retry();
                case Event.QRCodeScanned:
                    show("Đã quét mã. Hãy xác nhận đăng nhập trên điện thoại.");
                    break;
                case Event.QRCodeDeclined:
                    show("Đã từ chối đăng nhập.");
                    return actions.abort();
            }
        });
    } finally {
        server.close();
        for (const client of clients) client.end();
    }
}

async function main() {
    const api = await login();
    const { gridVerMap } = await api.getAllGroups();
    const ids = Object.keys(gridVerMap);
    if (!ids.length) return console.log("Tài khoản chưa tham gia nhóm nào.");

    const groups = new Map();
    for (let i = 0; i < ids.length; i += 20) {
        const batch = ids.slice(i, i + 20);
        const { gridInfoMap } = await api.getGroupInfo(batch);
        for (const id of batch) {
            const name = gridInfoMap[id]?.name;
            if (!name) continue;
            groups.set(id, name);
            console.log(id, JSON.stringify(name));
        }
    }
    if (!groups.size) return console.log("Không lấy được tên nhóm.");

    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
        const id = (await rl.question("Nhập ID nhóm (Enter để thoát): ")).trim();
        if (!id) return;
        if (!groups.has(id)) return console.log("ID không có trong danh sách. Đã hủy.");
        const text = await rl.question("Nội dung: ");
        if (!text.trim()) return console.log("Tin nhắn trống. Đã hủy.");
        console.log("Nhóm:", JSON.stringify(groups.get(id)), id);
        console.log("Tin nhắn:", JSON.stringify(text));
        if ((await rl.question("Gõ GUI để gửi: ")) !== "GUI") return console.log("Đã hủy.");

        const { message } = await api.sendMessage(text, id, ThreadType.Group);
        if (message?.msgId == null) return console.log("Chưa nhận được mã tin. Kiểm tra nhóm trước khi gửi lại.");
        console.log("Đã gửi. Mã tin:", message.msgId);
    } finally {
        rl.close();
    }
}

main().catch((error) => {
    console.error(error.message.split("\n")[0]);
    process.exitCode = 1;
});
