import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Keep the single Zalo login separate from the public state and scheduled jobs.
export function sessionStore(root) {
    const dir = join(root, "private");
    const file = join(dir, "session.json");
    const temporary = file + ".tmp";
    function read() {
        try {
            const saved = JSON.parse(readFileSync(file, "utf8"));
            if (!saved.owner || !saved.imei || !saved.userAgent || !Array.isArray(saved.cookie) || !saved.cookie.length)
                throw Error("Invalid saved session");
            return saved;
        } catch (error) {
            if (error.code === "ENOENT") return null;
            throw error;
        }
    }
    function save(api) {
        const { imei, userAgent, language, loginInfo } = api.getContext();
        const cookie = api.getCookie().toJSON().cookies;
        if (!imei || !userAgent || !cookie.length) throw Error("Incomplete login");
        const saved = {
            owner: String(api.getOwnId()),
            imei,
            userAgent,
            language,
            cookie,
            viewerKey: loginInfo?.viewerkey,
        };
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        try {
            writeFileSync(temporary, JSON.stringify(saved), { mode: 0o600 });
            renameSync(temporary, file);
        } finally {
            rmSync(temporary, { force: true });
        }
    }
    function clear() {
        rmSync(temporary, { force: true });
        rmSync(file, { force: true });
    }
    return { read, save, clear };
}
