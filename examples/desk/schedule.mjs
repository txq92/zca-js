import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { ThreadType } from "zca-js";
import { normalizeRule, nextAt } from "./recurrence.js";

export function validate(draft, groups) {
    const { ids, text, images } = draft;
    if (
        !Array.isArray(ids) ||
        !ids.length ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !groups.some((g) => g.id === id)) ||
        typeof text !== "string" ||
        text.length > 4000 ||
        !Array.isArray(images) ||
        images.length > 10 ||
        (!images.length && !text.trim())
    )
        throw Error("Invalid draft");
    return images.map((img, i) => {
        const match = /^data:image\/(png|jpeg|webp);base64,/.exec(img.src);
        if (!match || ![img.width, img.height].every((n) => Number.isInteger(n) && n > 0 && n <= 16384))
            throw Error("Invalid image");
        const data = Buffer.from(img.src.slice(match[0].length), "base64");
        if (!data.length || data.length > 5242880) throw Error("Invalid image size");
        return {
            data,
            filename: "ban-tin-" + (i + 1) + "." + match[1],
            metadata: { totalSize: data.length, width: img.width, height: img.height },
        };
    });
}

export async function send(s, draft) {
    if (s.busy || !s.live) throw Error("Unavailable");
    const photos = validate(draft, s.groups);
    const results = [];
    s.busy = true;
    try {
        for (const id of draft.ids) {
            if (!s.live) break;
            let ok = false;
            try {
                const result = await s.api.sendMessage(
                    { msg: draft.text, attachments: photos.length ? photos : undefined },
                    id,
                    ThreadType.Group,
                );
                const needsText = photos.length !== 1 && draft.text.length > 0;
                ok =
                    (!needsText || !!result.message?.msgId) &&
                    (!photos.length ||
                        (result.attachment?.length === photos.length &&
                            Array.from(result.attachment).every((a) => a?.msgId)));
            } catch {
                /* A text or image may already have been delivered. */
            }
            results.push({ id, ok });
        }
        return { results };
    } finally {
        s.busy = false;
    }
}

export function createQueue(dir) {
    mkdirSync(dir, { recursive: true });
    const jobs = new Map();
    const file = (job, ext = ".json") => join(dir, job.id + ext);
    function save(job) {
        writeFileSync(file(job, ".tmp"), JSON.stringify(job), { mode: 0o600 });
        renameSync(file(job, ".tmp"), file(job));
        jobs.set(job.id, job);
    }
    function finish(job, status, results = [], now = Date.now()) {
        if (job.rule && status !== "cancelled") {
            const following = nextAt(job.rule, Math.max(job.at, now));
            if (following !== null) {
                save({ ...job, status: "waiting", at: following, last: { at: job.at, status }, results });
                return;
            }
        }
        save({ ...job, status, results });
        rmSync(file(job, ".payload"), { force: true });
    }
    for (const f of readdirSync(dir)) {
        if (!/^[a-f0-9-]{36}\.json$/.test(f)) continue;
        const job = JSON.parse(readFileSync(join(dir, f), "utf8"));
        if (f !== job.id + ".json") throw Error("Invalid job");
        if (job.status === "sending") finish(job, "uncertain");
        else if (job.status === "waiting" && job.at <= Date.now()) finish(job, "missed");
        else jobs.set(job.id, job);
    }
    return {
        list(owner) {
            return [...jobs.values()].filter((j) => j.owner === owner).sort((a, b) => a.at - b.at);
        },
        add(owner, draft, groups) {
            if (!Number.isSafeInteger(draft.at) || draft.at <= Date.now() || draft.at > 8640000000000000)
                throw Error("Invalid time");
            validate(draft, groups);
            const { ids, text, images, at } = draft;
            const rule = draft.rule == null ? null : normalizeRule(draft.rule);
            if (rule && nextAt(rule, Date.now()) !== at) throw Error("Invalid first occurrence");
            const job = {
                rule,
                id: randomUUID(),
                owner,
                at,
                status: "waiting",
                excerpt: text.slice(0, 150),
                photos: images.length,
                targets: ids.map((id) => ({ id, name: groups.find((g) => g.id === id).name })),
            };
            writeFileSync(file(job, ".payload"), JSON.stringify({ ids, text, images }), { mode: 0o600, flag: "wx" });
            save(job);
            return { id: job.id };
        },
        cancel(owner, id) {
            const job = jobs.get(id);
            if (!job || job.owner !== owner || job.status !== "waiting") throw Error("Cannot cancel");
            finish(job, "cancelled");
        },
        async tick(owner, s, now = Date.now()) {
            for (const job of jobs.values()) {
                if (job.status !== "waiting" || job.at > now) continue;
                if (now - job.at >= 60000) {
                    finish(job, "missed", [], now);
                    continue;
                }
                if (job.owner === "demo") {
                    finish(job, "demo", [], now);
                    continue;
                }
                if (job.owner !== owner || !s.live) {
                    finish(job, "offline", [], now);
                    continue;
                }
                if (s.busy) continue;
                if (job.targets.some((t) => !s.groups.some((g) => g.id === t.id && g.name === t.name))) {
                    finish(job, "changed", [], now);
                    continue;
                }
                save({ ...job, status: "sending" });
                let results;
                try {
                    const draft = JSON.parse(readFileSync(file(job, ".payload"), "utf8"));
                    results = (await send(s, draft)).results;
                } catch {
                    finish(job, "uncertain", [], now);
                    return;
                }
                finish(
                    job,
                    results.length === job.targets.length && results.every((r) => r.ok) ? "done" : "uncertain",
                    results,
                    now,
                );
                return;
            }
        },
    };
}
