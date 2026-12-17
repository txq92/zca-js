import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function autoForward(root, owner, connected, deliver) {
    const dir = join(root, "forwarding");
    const file = join(dir, createHash("sha256").update(owner).digest("hex") + ".json");
    let setting = {};
    let pending = Promise.resolve();
    function activate(id, name) {
        setting = id ? { id, name, since: Date.now(), sent: 0, failed: 0 } : {};
    }
    return {
        state: () => setting,
        async restore(loadFriends) {
            const initial = setting;
            try {
                const { id } = JSON.parse(readFileSync(file, "utf8"));
                if (id === null) return;
                initial.checking = true;
                const friends = await loadFriends();
                if (setting !== initial) return;
                if (!friends.has(id)) throw Error();
                activate(id, friends.get(id));
            } catch (error) {
                if (setting === initial && error.code !== "ENOENT") setting = { unavailable: true };
            }
        },
        configure(id, friends) {
            if (id !== null && (!connected() || !friends?.has(id))) throw Error("Invalid recipient");
            mkdirSync(dir, { recursive: true, mode: 0o700 });
            writeFileSync(file + ".tmp", JSON.stringify({ id }), { mode: 0o600 });
            renameSync(file + ".tmp", file);
            activate(id, friends?.get(id));
        },
        receive(item) {
            const current = setting;
            if (
                !current.id ||
                !connected() ||
                !item?.forwardId ||
                item.group ||
                item.own ||
                item.thread === current.id ||
                item.thread === owner ||
                item.time < current.since ||
                (item.text.startsWith("👤 Người gửi: ") && item.text.includes("\n🕐 Thời gian: "))
            )
                return;
            pending = pending.then(async () => {
                if (current !== setting || !connected()) return;
                try {
                    await deliver(current.id, item);
                    current.sent++;
                } catch {
                    current.failed++;
                }
            });
            return pending;
        },
    };
}
