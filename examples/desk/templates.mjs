import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { validateContent } from "./schedule.mjs";

export function templateStore(root, owner) {
    const dir = join(root, "templates", createHash("sha256").update(owner).digest("hex"));
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const index = join(dir, "index.json");
    let items = [];
    try {
        items = JSON.parse(readFileSync(index, "utf8"));
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    const file = (item) => join(dir, item.version + ".json");
    function commit(next, previous) {
        writeFileSync(index + ".tmp", JSON.stringify(next), { mode: 0o600 });
        renameSync(index + ".tmp", index);
        items = next;
        if (previous) rmSync(file(previous), { force: true });
    }
    function current(id, version) {
        const item = items.find((t) => t.id === id);
        if (!item || item.version !== version) throw Error("Template changed");
        return item;
    }
    return {
        list: () => items,
        read({ id, version }) {
            return JSON.parse(readFileSync(file(current(id, version)), "utf8"));
        },
        save({ id, version, title, text, images, localId }) {
            const previous = id ? current(id, version) : null;
            if (typeof title !== "string" || !title.trim() || title.length > 80) throw Error("Invalid title");
            if (localId && items.some((t) => t.localId === localId)) throw Error("Already imported");
            validateContent({ text, images });
            const item = {
                id: id || randomUUID(),
                version: randomUUID(),
                title: title.trim(),
                text: text.slice(0, 120),
                photos: images.length,
                localId: previous?.localId || localId,
            };
            writeFileSync(file(item), JSON.stringify({ ...item, text, images }), { mode: 0o600, flag: "wx" });
            commit([item, ...items.filter((t) => t.id !== item.id)], previous);
            return item;
        },
        remove({ id, version }) {
            const previous = current(id, version);
            commit(
                items.filter((t) => t.id !== id),
                previous,
            );
        },
    };
}
